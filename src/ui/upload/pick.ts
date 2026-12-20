/** Up to four records run together (team plan: compare at most 4). */
export const MAX_PICK = 4;

/** Picks or unpicks a record by id. When four are already picked, a new pick is refused. Always returns a new array. */
export function togglePick(picked: readonly string[], id: string): string[] {
  if (picked.includes(id)) return picked.filter((other) => other !== id);
  if (picked.length >= MAX_PICK) return [...picked];
  return [...picked, id];
}
