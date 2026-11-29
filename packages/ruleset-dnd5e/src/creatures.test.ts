import { describe, expect, it } from "vitest";
import { roll } from "@mimicbox/dice";
import { blankCreature, checkCreature, creatureMonster, homebrewCreatureId, homebrewMonsterId, mergeCreatures, readCreatures, readDice, rollSegments, type HomebrewCreature } from "./index.js";

const bog = (): HomebrewCreature => ({
  ...blankCreature("bog"),
  name: "  Bog   hag  ",
  size: "Medium",
  type: "Fey",
  alignment: "Neutral Evil",
  cr: "3",
  ac: 15,
  hp: "8d8 + 16",
  initiative: 2,
  speed: "30 ft., swim 30 ft.",
  abilities: { str: 16, dex: 14, con: 14, int: 12, wis: 13, cha: 15 },
  saves: ["con", "wis"],
  senses: "darkvision 60 ft.",
  languages: "Common, Sylvan",
  actions: [
    { section: "Actions", name: "Claws", attack: 5, damage: "2d6+3", text: "Slashing damage, reach 5 ft." },
    { section: "Traits", name: "Amphibious", attack: null, damage: null, text: "The hag can breathe air and water." },
    { section: "Reactions", name: "Spiteful Curse", attack: null, damage: "1d6", text: "Psychic damage to the creature that hit her." },
  ],
  updatedAt: "2026-11-29T10:00:00.000Z",
});

describe("the DM's own creatures", () => {
  it("are checked and cleaned", () => {
    const { creature, problems } = checkCreature(bog());
    expect(problems).toEqual([]);
    expect(creature).toMatchObject({ name: "Bog hag", hp: "8d8+16", saves: ["con", "wis"] });
    expect(creature!.actions[0]).toMatchObject({ damage: "2d6+3", attack: 5 });
  });

  it("say what to fix, in plain words", () => {
    const bad = { ...bog(), name: " ", cr: "31", ac: 0, hp: "lots", initiative: 2.5, abilities: { ...bog().abilities, str: 40 }, actions: [{ section: "Lair", name: "", attack: 99, damage: "1d7", text: "" }] };
    const { creature, problems } = checkCreature(bad);
    expect(creature).toBeNull();
    expect(problems).toEqual([
      "Give the creature a name.",
      "Choose a challenge rating from 0 to 30.",
      "Armor class must be a whole number from 1 to 40.",
      expect.stringMatching(/^Hit points need a dice formula/),
      "The initiative bonus must be a whole number from −10 to +30.",
      "Strength must be a score from 1 to 30.",
      "Trait or action 1 needs a name.",
      "Trait or action 1: choose Traits, Actions, Bonus Actions or Reactions.",
      "Trait or action 1: the attack bonus must be a whole number from −10 to +30.",
      "Trait or action 1: damage needs a dice formula such as 1d8+3.",
    ]);
    expect(checkCreature("goblin").problems).toEqual(["That isn't a creature."]);
    expect(checkCreature({ ...bog(), actions: Array.from({ length: 13 }, () => bog().actions[1]) }).problems).toEqual(["A creature can have up to 12 traits and actions."]);
  });

  it("read only sensible dice", () => {
    expect(readDice("3d6")).toEqual({ count: 3, die: 6, bonus: 0 });
    expect(readDice("19d12 − 4")).toEqual({ count: 19, die: 12, bonus: -4 });
    for (const bad of ["0d6", "3d7", "100d6", "d6", "3d6+1d4", "3d6*2", ""]) expect(readDice(bad), bad).toBeNull();
  });

  it("become stat blocks like the SRD's, with saves and XP from the challenge rating", () => {
    const m = creatureMonster(checkCreature(bog()).creature!);
    expect(m).toMatchObject({ id: "home:bog", name: "Bog hag", ac: 15, hp: { average: 52, formula: "8d8 + 16" }, initiative: { bonus: 2, score: 12 }, cr: "3", xp: 700, pb: 2 });
    expect(m.abilities.con).toEqual({ score: 14, mod: 2, save: 4 });
    expect(m.abilities.str).toEqual({ score: 16, mod: 3, save: 3 });
    expect(m.sections.map((s) => s.title)).toEqual(["Traits", "Actions", "Reactions"]);
    expect(m.own?.id).toBe("bog");
    expect(homebrewCreatureId(m.id)).toBe("bog");
    expect(homebrewCreatureId("goblin-boss")).toBeNull();
    expect(homebrewMonsterId("bog")).toBe(m.id);
  });

  it("roll their attacks and damage like the SRD stat blocks", () => {
    const m = creatureMonster(checkCreature(bog()).creature!);
    const claws = m.sections.find((s) => s.title === "Actions")!.entries[0]!;
    expect(claws.text).toBe("*Attack Roll:* +5. *Hit:* 10 (2d6 + 3) damage. Slashing damage, reach 5 ft.");
    const rolls = rollSegments(claws.text).filter((s) => typeof s !== "string");
    expect(rolls).toEqual([
      { roll: "1d20+5", label: "+5", kind: "attack" },
      { roll: "2d6+3", label: "10 (2d6 + 3)", kind: "damage" },
    ]);
    for (let i = 0; i < 50; i++) {
      const hit = roll(rolls[0]!.roll).total;
      expect(hit).toBeGreaterThanOrEqual(6);
      expect(hit).toBeLessThanOrEqual(25);
      const dmg = roll(rolls[1]!.roll).total;
      expect(dmg).toBeGreaterThanOrEqual(5);
      expect(dmg).toBeLessThanOrEqual(15);
    }
    // A save-style action with damage and no attack: the damage still rolls.
    const curse = m.sections.find((s) => s.title === "Reactions")!.entries[0]!;
    expect(curse.text).toBe("3 (1d6) damage. Psychic damage to the creature that hit her.");
    expect(rollSegments(curse.text).filter((s) => typeof s !== "string")).toEqual([{ roll: "1d6", label: "3 (1d6)", kind: "damage" }]);
  });

  it("from a file keep only good ones, once each", () => {
    const list = readCreatures([bog(), { ...bog(), name: "Again" }, { ...bog(), id: "x", hp: "many" }, null, "goblin"]);
    expect(list.map((c) => c.name)).toEqual(["Bog hag"]);
    expect(readCreatures("nope")).toEqual([]);
  });

  it("merge keeping the newer copy", () => {
    const old = { ...bog(), name: "Old", updatedAt: "2026-01-01T00:00:00.000Z" };
    const fresh = { ...bog(), name: "New", updatedAt: "2026-06-01T00:00:00.000Z" };
    const other = { ...bog(), id: "other" };
    expect(mergeCreatures([old], [fresh, other]).map((c) => c.name)).toEqual(["New", "  Bog   hag  "]);
    expect(mergeCreatures([fresh], [old]).map((c) => c.name)).toEqual(["New"]);
  });
});
