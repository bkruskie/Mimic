/**
 * Merging characters from another device (linking a second device). Documents are matched by id and the newer copy,
 * by `updatedAt`, wins. Nothing is dropped without being listed, so the app can tell the player what happened.
 */
import type { StoredDocument } from "./index.js";

export interface MergeResult<T extends StoredDocument> {
  /** Documents to save on this device: everything added or updated. */
  save: T[];
  /** New to this device. */
  added: T[];
  /** This device had an older copy; `replaced` holds the copy each one replaces, in the same order. */
  updated: T[];
  replaced: T[];
  /** Both had it and this device's copy is newer, so it stays. */
  kept: T[];
  /** Both had the same copy (the same updated time). */
  same: T[];
}

/** Milliseconds since 1970, or -Infinity for a time that can't be read, so an unreadable time never wins. */
function time(doc: StoredDocument): number {
  const t = Date.parse(doc.updatedAt);
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

/** Merges `incoming` into `local`. Neither list is changed. If `incoming` lists an id twice, its newer copy counts. */
export function mergeDocuments<T extends StoredDocument>(local: readonly T[], incoming: readonly T[]): MergeResult<T> {
  const mine = new Map(local.map((d) => [d.id, d]));
  const theirs = new Map<string, T>();
  for (const d of incoming) {
    const seen = theirs.get(d.id);
    if (!seen || time(d) > time(seen)) theirs.set(d.id, d);
  }
  const result: MergeResult<T> = { save: [], added: [], updated: [], replaced: [], kept: [], same: [] };
  for (const d of theirs.values()) {
    const have = mine.get(d.id);
    if (!have) {
      result.added.push(d);
      result.save.push(d);
    } else if (time(d) > time(have)) {
      result.updated.push(d);
      result.replaced.push(have);
      result.save.push(d);
    } else if (time(d) < time(have)) result.kept.push(have);
    else result.same.push(have);
  }
  return result;
}
