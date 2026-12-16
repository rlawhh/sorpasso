import type { UploadedRecord } from './records';

/** Up to four records run together (team plan: compare at most 4). */
export const MAX_PICK = 4;

/** Picks or unpicks a record by id. When four are already picked, a new pick is refused. Always returns a new array. */
export function togglePick(picked: readonly string[], id: string): string[] {
  if (picked.includes(id)) return picked.filter((other) => other !== id);
  if (picked.length >= MAX_PICK) return [...picked];
  return [...picked, id];
}

/** The base record that gaps are measured against: the newest picked one, or null when nothing is picked. */
export function baseRecord(
  records: readonly UploadedRecord[],
  picked: readonly string[],
): UploadedRecord | null {
  let base: UploadedRecord | null = null;
  for (const record of records) {
    if (picked.includes(record.id) && (!base || record.startMs > base.startMs))
      base = record;
  }
  return base;
}
