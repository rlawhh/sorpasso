/** How long a button waits for its second press before it is an ordinary button again. */
const WAIT_MS = 4000;
const ASK = '한 번 더 누르면 지워요';

/**
 * A button that throws something away asks once more: the first press only changes its words, the second, within a
 * few seconds, does it. Nothing covers the page and nothing has to be closed; whoever pressed by mistake just goes on.
 */
export function askTwice(button: HTMLButtonElement, act: () => void): void {
  const words = button.textContent;
  // Where the button is named for a screen reader, the question is said there too.
  const name = button.getAttribute('aria-label');
  let waiting = 0;
  const rest = (): void => {
    clearTimeout(waiting);
    waiting = 0;
    button.textContent = words;
    if (name) button.setAttribute('aria-label', name);
    button.classList.remove('is-asking');
  };
  button.addEventListener('click', () => {
    if (waiting) {
      rest();
      act();
      return;
    }
    button.textContent = ASK;
    if (name) button.setAttribute('aria-label', `${name}. ${ASK}`);
    button.classList.add('is-asking');
    waiting = window.setTimeout(rest, WAIT_MS);
  });
  // Moving on to something else is an answer too.
  button.addEventListener('blur', () => {
    if (waiting) rest();
  });
}
