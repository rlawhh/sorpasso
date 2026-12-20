/** Graphs are drawn in a box of 1000 x 100 that the page stretches to the room there is. */
export const PLOT_WIDTH = 1000;
export const PLOT_HEIGHT = 100;

/** An SVG path through the points. */
export function linePath(points: readonly (readonly [number, number])[]) {
  return `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`;
}

export interface SlideEvents {
  /** The share of the width (0 to 1) that was pressed, dragged to or reached with the arrow keys. */
  onSlide(share: number): void;
  /** The share it stands at now; the arrow keys go on from there. */
  now(): number;
  /** Given, a mouse only has to point, and this tells it left. */
  onLeave?(): void;
}

const KEY_STEPS: Record<string, number> = {
  ArrowLeft: -0.01,
  ArrowRight: 0.01,
  Home: -1,
  End: 1,
};

/** Lets mouse, finger and keyboard move along a graph. */
export function slideAlong(
  element: HTMLElement,
  { onSlide, now, onLeave }: SlideEvents,
): void {
  const clamp = (share: number) => Math.min(Math.max(share, 0), 1);
  const slide = ({ clientX }: PointerEvent) => {
    const { left, width } = element.getBoundingClientRect();
    onSlide(clamp((clientX - left) / width));
  };
  let pressed = false;
  element.addEventListener('pointerdown', (event) => {
    pressed = true;
    element.setPointerCapture(event.pointerId);
    slide(event);
  });
  element.addEventListener('pointermove', (event) => {
    if (pressed || (onLeave && event.pointerType === 'mouse')) slide(event);
  });
  for (const end of ['pointerup', 'pointercancel']) {
    element.addEventListener(end, () => (pressed = false));
  }
  // A finger lifting off keeps the spot: there is no other way to read it on a phone.
  element.addEventListener('pointerleave', (event) => {
    if (!pressed && event.pointerType === 'mouse') onLeave?.();
  });
  element.addEventListener('keydown', (event) => {
    const step = KEY_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    onSlide(clamp(now() + step));
  });
}

export interface ProbeRow {
  value: string;
  label: string;
  colour?: string;
}

/**
 * A reading line that follows the mouse (or stands at the slider's own place under keyboard focus) and says every
 * series there, value first. It moves nothing else.
 */
export function probeAlong(
  element: HTMLElement,
  read: (share: number) => ProbeRow[],
  now: () => number,
): void {
  const line = document.createElement('i');
  line.className = 'plot-probe';
  const tip = document.createElement('output');
  tip.className = 'plot-tip';
  element.append(line, tip);
  const hide = () => {
    line.hidden = tip.hidden = true;
  };
  const show = (share: number) => {
    tip.replaceChildren(
      ...read(share).map(({ value, label, colour }) => {
        const row = document.createElement('span');
        if (colour) {
          const key = document.createElement('i');
          key.style.background = colour;
          row.append(key);
        }
        const strong = document.createElement('b');
        strong.textContent = value;
        row.append(strong, label);
        return row;
      }),
    );
    line.style.left = tip.style.left = `${share * 100}%`;
    tip.classList.toggle('plot-tip-left', share > 0.5);
    line.hidden = tip.hidden = false;
  };
  hide();
  element.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || event.buttons) return hide();
    const { left, width } = element.getBoundingClientRect();
    show(Math.min(Math.max((event.clientX - left) / width, 0), 1));
  });
  element.addEventListener('pointerleave', hide);
  element.addEventListener('pointerdown', hide);
  element.addEventListener('keyup', () => show(now()));
  element.addEventListener('focus', () => {
    if (element.matches(':focus-visible')) show(now());
  });
  element.addEventListener('blur', hide);
}

/** Names are whatever their owner typed: shown as text, never read as markup. */
export const plain = (words: string) =>
  words.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);
