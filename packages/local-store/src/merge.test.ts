import { describe, expect, it } from "vitest";
import { mergeDocuments } from "./merge.js";

const doc = (id: string, name: string, updatedAt: string) => ({ id, ruleset: "dnd5e-2024", name, updatedAt });

describe("mergeDocuments", () => {
  const wrenOld = doc("w", "Wren", "2026-11-26T10:00:00.000Z");
  const wrenNew = doc("w", "Wren Ashdown", "2026-11-28T09:00:00.000Z");
  const bram = doc("b", "Bram", "2026-11-20T00:00:00.000Z");
  const ilsa = doc("i", "Ilsa", "2026-11-21T00:00:00.000Z");

  it("adds what's new, takes newer copies and keeps this device's newer ones", () => {
    // This device has the older Wren and Ilsa; the other has the newer Wren and Bram.
    const here = mergeDocuments([wrenOld, ilsa], [wrenNew, bram]);
    expect(here.added).toEqual([bram]);
    expect(here.updated).toEqual([wrenNew]);
    expect(here.replaced).toEqual([wrenOld]);
    expect(here.kept).toEqual([]);
    expect(here.save).toEqual([wrenNew, bram]);
    // The other way round: the older Wren is not taken.
    const there = mergeDocuments([wrenNew, bram], [wrenOld, ilsa]);
    expect(there.added).toEqual([ilsa]);
    expect(there.updated).toEqual([]);
    expect(there.kept).toEqual([wrenNew]);
    expect(there.save).toEqual([ilsa]);
  });

  it("ends with the same characters on both devices", () => {
    const a = [wrenNew, bram];
    const b = [wrenOld, ilsa];
    const apply = (local: typeof a, incoming: typeof a) => {
      const r = mergeDocuments(local, incoming);
      const byId = new Map(local.map((d) => [d.id, d]));
      for (const d of r.save) byId.set(d.id, d);
      return [...byId.values()].sort((x, y) => x.id.localeCompare(y.id));
    };
    expect(apply(a, b)).toEqual(apply(b, a));
    expect(apply(a, b)).toEqual([bram, ilsa, wrenNew]);
  });

  it("treats the same updated time as the same copy, and changes nothing", () => {
    const r = mergeDocuments([bram], [{ ...bram }]);
    expect(r.same).toEqual([bram]);
    expect(r.save).toEqual([]);
  });

  it("never lets an unreadable time win, and counts an id sent twice once", () => {
    const broken = doc("w", "Wren?", "not a date");
    expect(mergeDocuments([wrenOld], [broken]).kept).toEqual([wrenOld]);
    expect(mergeDocuments([broken], [wrenOld]).updated).toEqual([wrenOld]);
    const r = mergeDocuments([], [wrenOld, wrenNew, wrenOld]);
    expect(r.added).toEqual([wrenNew]);
  });

  it("does not change its inputs", () => {
    const local = [wrenOld];
    const incoming = [wrenNew];
    mergeDocuments(local, incoming);
    expect(local).toEqual([wrenOld]);
    expect(incoming).toEqual([wrenNew]);
  });
});
