/**
 * Ready-made characters, so a new player can try the sheet (or join a game) before building their own. Each is
 * an ordinary level 1 character made from SRD 5.2.1 options with the same builder functions the app uses, with
 * every choice made, so it passes the same checks as an imported file. Names and notes are written for Mimic Box.
 *
 * Each call makes fresh copies with new ids, so taking a sample twice gives two separate characters.
 */
import { createCharacter, fullHeal, grantEquipment } from "./character.js";
import { findBackground, findClass } from "./content.js";
import type { AbilityScores, Character, Content, FeatChoice } from "./types.js";

export interface SampleCharacter {
  /** Stable key, for tests and the picker. */
  key: string;
  /** One line for the picker: "Human fighter, level 1. Shield, longsword and a soldier's nerve." */
  blurb: string;
  make: (content: Content) => Character;
}

const scores = (str: number, dex: number, con: number, int: number, wis: number, cha: number): AbilityScores => ({ str, dex, con, int, wis, cha });

interface Recipe {
  name: string;
  classId: string;
  speciesId: string;
  backgroundId: string;
  /** Standard array, placed. */
  base: AbilityScores;
  increases: Partial<AbilityScores>;
  species?: Partial<Character["build"]["species"]>;
  skills: Character["build"]["classes"][number]["skills"];
  choices?: Record<string, string>;
  weaponMasteries?: string[];
  feats?: FeatChoice[];
  magicInitiate?: FeatChoice["magicInitiate"];
  spells?: Character["spells"];
  /** Starting equipment option labels, for the class and the background. */
  equipment: { cls: string; bg: string };
  notes: Character["notes"];
}

function build(content: Content, r: Recipe): Character {
  let c = createCharacter(content, { name: r.name, classId: r.classId, speciesId: r.speciesId, backgroundId: r.backgroundId, baseAbilities: r.base });
  c = {
    ...c,
    build: {
      ...c.build,
      abilityMethod: "standard",
      species: { ...c.build.species, ...r.species },
      background: { id: r.backgroundId, abilityIncreases: r.increases },
      classes: [{ ...c.build.classes[0]!, skills: r.skills, choices: r.choices ?? {}, weaponMasteries: r.weaponMasteries ?? [] }],
      feats: [
        ...c.build.feats.map((f) => (f.source === "background" && r.magicInitiate ? { ...f, magicInitiate: r.magicInitiate } : f)),
        ...(r.feats ?? []),
      ],
    },
    spells: r.spells ?? c.spells,
    notes: r.notes,
  };
  const cls = findClass(content, r.classId).startingEquipment.find((o) => o.label === r.equipment.cls);
  const bg = findBackground(content, r.backgroundId).equipment.find((o) => o.label === r.equipment.bg);
  if (cls) c = grantEquipment(c, content, cls.items, cls.gp);
  if (bg) c = grantEquipment(c, content, bg.items, bg.gp);
  return fullHeal(c, content);
}

export const SAMPLE_CHARACTERS: SampleCharacter[] = [
  {
    key: "corin",
    blurb: "Human fighter, level 1. Chain mail, a greatsword and a soldier's nerve.",
    make: (content) =>
      build(content, {
        name: "Corin Vale",
        classId: "fighter",
        speciesId: "human",
        backgroundId: "soldier",
        base: scores(15, 13, 14, 8, 12, 10),
        increases: { str: 2, con: 1 },
        species: { skill: "perception" },
        skills: ["athletics", "survival"],
        weaponMasteries: ["greatsword", "flail", "javelin"],
        feats: [
          { id: "great-weapon-fighting", source: "class:fighter:fighting-style" },
          { id: "alert", source: "species" },
        ],
        equipment: { cls: "A", bg: "A" },
        notes: {
          appearance: "Broad, sunburnt, a nose broken twice. Keeps her company's grey cloak though the company is gone.",
          personality: "Says little, notices exits. Can't walk past someone being bullied.",
          backstory: "Served six years on the river forts. Came to the coast looking for honest work and found the docks instead.",
          other: "",
        },
      }),
  },
  {
    key: "ilsa",
    blurb: "Elf wizard, level 1. Sleep, Magic Missile and sixty feet of darkvision.",
    make: (content) =>
      build(content, {
        name: "Ilsa Fenwick",
        classId: "wizard",
        speciesId: "elf",
        backgroundId: "sage",
        base: scores(8, 14, 13, 15, 12, 10),
        increases: { int: 2, con: 1 },
        species: { option: "high-elf", spellAbility: "int", skill: "perception" },
        skills: ["arcana", "investigation"],
        magicInitiate: { list: "wizard", ability: "int", cantrips: ["light", "minor-illusion"], spell: "feather-fall" },
        spells: { cantrips: ["fire-bolt", "mage-hand", "ray-of-frost"], prepared: ["magic-missile", "shield", "sleep", "detect-magic"] },
        equipment: { cls: "A", bg: "A" },
        notes: {
          appearance: "Ink on her fingers, a wide hat with a dent in it, a spellbook tied shut with fishing line.",
          personality: "Curious past the point of sense. Writes everything down, including insults.",
          backstory: "Copied charts for the harbour office until she found a margin note no chart-maker would have written.",
          other: "",
        },
      }),
  },
  {
    key: "brannoc",
    blurb: "Dwarf cleric, level 1. Healing Word, Guiding Bolt and a heavy mace.",
    make: (content) =>
      build(content, {
        name: "Brannoc Ashford",
        classId: "cleric",
        speciesId: "dwarf",
        backgroundId: "acolyte",
        base: scores(14, 8, 13, 10, 15, 12),
        increases: { wis: 2, cha: 1 },
        skills: ["insight", "medicine"],
        choices: { divineOrder: "protector" },
        magicInitiate: { list: "cleric", ability: "wis", cantrips: ["guidance", "spare-the-dying"], spell: "bless" },
        spells: { cantrips: ["sacred-flame", "light", "thaumaturgy"], prepared: ["healing-word", "guiding-bolt", "cure-wounds", "shield-of-faith"] },
        equipment: { cls: "A", bg: "A" },
        notes: {
          appearance: "Beard in three braids, each tied with a lighthouse keeper's brass ring.",
          personality: "Cheerful until someone mocks the drowned. Hums hymns badly.",
          backstory: "Tends the shrine of the tide-lamp in the harbour. Sailors still bring him their bad dreams.",
          other: "",
        },
      }),
  },
];

/** A fresh copy of one sample character, with its own id. */
export function sampleCharacter(content: Content, key: string): Character {
  const s = SAMPLE_CHARACTERS.find((x) => x.key === key);
  if (!s) throw new Error(`There is no sample character called ${key}.`);
  return s.make(content);
}
