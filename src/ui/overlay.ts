/**
 * Puts a screen on top of `root` like a dialog: what is under it can't be reached by mouse or keyboard while it
 * is open. The returned function takes the screen away again and gives the focus back to where it was.
 */
export function openOverlay(
  root: HTMLElement,
  element: HTMLElement,
): () => void {
  const opener =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const under = [...root.children].filter(
    (child): child is HTMLElement =>
      child instanceof HTMLElement && !child.inert,
  );
  for (const child of under) child.inert = true;
  root.append(element);
  return () => {
    element.remove();
    for (const child of under) child.inert = false;
    opener?.focus({ preventScroll: true });
  };
}
