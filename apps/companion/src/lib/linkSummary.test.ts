import { mergeDocuments } from "@mimicbox/local-store";
import { describe, expect, it } from "vitest";
import { linkSummary, nameList } from "./linkSummary";

const doc = (id: string, name: string, updatedAt: string) => ({ id, ruleset: "dnd5e-2024", name, updatedAt });

describe("linkSummary", () => {
  it("lists what was added, updated, kept and already the same", () => {
    const r = mergeDocuments(
      [doc("w", "Wren", "2026-11-28T00:00:00Z"), doc("b", "Bram", "2026-11-20T00:00:00Z"), doc("o", "Oryn", "2026-11-01T00:00:00Z")],
      [doc("w", "Wren", "2026-11-26T00:00:00Z"), doc("i", "Ilsa", "2026-11-21T00:00:00Z"), doc("b", "Bram", "2026-11-20T00:00:00Z"), doc("o", "Oryn", "2026-11-02T00:00:00Z")],
    );
    expect(linkSummary(r, ["Kip: This character was saved by a newer version of Mimic Box. Update the app to open it."])).toEqual([
      "Added Ilsa.",
      "Updated Oryn to the newer copy from the other device. The older copy is in Deleted characters.",
      "Kept this device's copy of Wren, because it is newer.",
      "Bram was already the same on both devices.",
      "Not received: Kip: This character was saved by a newer version of Mimic Box. Update the app to open it.",
    ]);
  });

  it("says so when the other device sent nothing", () => {
    expect(linkSummary(mergeDocuments([], []), [])).toEqual(["The other device had no characters to send."]);
    expect(nameList(["A", "B", "C"])).toBe("A, B and C");
  });
});
