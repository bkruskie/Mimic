/** What linking a device did to this device's vault, in plain lines for the player. */
import type { MergeResult, StoredDocument } from "@mimicbox/local-store";

export function nameList(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function linkSummary(result: MergeResult<StoredDocument>, problems: string[]): string[] {
  const names = (docs: StoredDocument[]) => nameList(docs.map((d) => d.name));
  const lines: string[] = [];
  if (result.added.length) lines.push(`Added ${names(result.added)}.`);
  if (result.updated.length) {
    lines.push(`Updated ${names(result.updated)} to the newer copy from the other device. The older copy is in Deleted characters.`);
  }
  if (result.kept.length) lines.push(`Kept this device's copy of ${names(result.kept)}, because it is newer.`);
  if (result.same.length) lines.push(`${names(result.same)} ${result.same.length === 1 ? "was" : "were"} already the same on both devices.`);
  if (!result.added.length && !result.updated.length && !result.kept.length && !result.same.length && !problems.length) {
    lines.push("The other device had no characters to send.");
  }
  for (const p of problems) lines.push(`Not received: ${p}`);
  return lines;
}
