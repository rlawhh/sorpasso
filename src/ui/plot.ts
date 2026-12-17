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
