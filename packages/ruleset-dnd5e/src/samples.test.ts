import { beforeAll, describe, expect, it } from "vitest";
import { SAMPLE_CHARACTERS, derive, exportCharacter, importCharacter, loadSpells, sampleCharacter, srdContent as content } from "./index.js";

beforeAll(async () => {
  await loadSpells(content);
});

describe("sample characters", () => {
  it("offers two or three", () => {
    expect(SAMPLE_CHARACTERS.length).toBeGreaterThanOrEqual(2);
    expect(SAMPLE_CHARACTERS.length).toBeLessThanOrEqual(3);
    expect(new Set(SAMPLE_CHARACTERS.map((s) => s.key)).size).toBe(SAMPLE_CHARACTERS.length);
  });

  for (const s of SAMPLE_CHARACTERS) {
    describe(s.key, () => {
      const c = s.make(content);
      const sheet = derive(c, content);

      it("passes the same checks as an imported file, through a round trip", () => {
        const back = importCharacter(JSON.parse(JSON.stringify(exportCharacter(c, content))), content);
        expect(back).toEqual(c);
      });

      it("is level 1 to 3 with every choice made", () => {
        expect(sheet.level).toBeGreaterThanOrEqual(1);
        expect(sheet.level).toBeLessThanOrEqual(3);
        expect(sheet.pending).toEqual([]);
      });

      it("starts at full hit points with equipment, and every spell is in the pack", () => {
        expect(c.state.hp).toBe(sheet.hp.max.value);
        expect(c.state.hp).toBeGreaterThan(0);
        expect(c.inventory.length).toBeGreaterThan(0);
        expect(c.inventory.every((i) => i.ref !== null || i.name.length > 0)).toBe(true);
        const spells = [...c.spells.cantrips, ...c.spells.prepared, ...c.build.feats.flatMap((f) => (f.magicInitiate ? [...f.magicInitiate.cantrips, f.magicInitiate.spell ?? ""] : []))];
        for (const id of spells) expect((content.spells ?? []).some((x) => x.id === id), id).toBe(true);
      });

      it("is written for Mimic Box", () => {
        expect(c.name.trim()).not.toBe("");
        expect(c.notes.backstory.trim()).not.toBe("");
        expect(s.blurb.length).toBeLessThan(90);
      });
    });
  }

  it("makes a new id each time, so taking a sample twice gives two characters", () => {
    const a = sampleCharacter(content, SAMPLE_CHARACTERS[0]!.key);
    const b = sampleCharacter(content, SAMPLE_CHARACTERS[0]!.key);
    expect(a.id).not.toBe(b.id);
    expect(() => sampleCharacter(content, "nobody")).toThrow();
  });
});
