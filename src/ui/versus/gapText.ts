/** Seconds between two, as they are shown: whole ones, but tenths under a second, so two who are apart never show as level. */
export function gapText(seconds: number): string {
  if (seconds < 1) return `${seconds.toFixed(1)}초`;
  const whole = Math.round(seconds);
  return whole < 60
    ? `${whole}초`
    : `${Math.floor(whole / 60)}분${whole % 60 ? ` ${whole % 60}초` : ''}`;
}
