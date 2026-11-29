/** Content and character types for the dnd5e-2024 ruleset. Content types mirror the JSON written by tools/srd-import. */

export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type Ability = (typeof ABILITIES)[number];

export const ABILITY_NAMES: Record<Ability, string> = {
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
};

export const SKILLS = {
  acrobatics: { name: "Acrobatics", ability: "dex" },
  animalHandling: { name: "Animal Handling", ability: "wis" },
  arcana: { name: "Arcana", ability: "int" },
  athletics: { name: "Athletics", ability: "str" },
  deception: { name: "Deception", ability: "cha" },
  history: { name: "History", ability: "int" },
  insight: { name: "Insight", ability: "wis" },
  intimidation: { name: "Intimidation", ability: "cha" },
  investigation: { name: "Investigation", ability: "int" },
  medicine: { name: "Medicine", ability: "wis" },
  nature: { name: "Nature", ability: "int" },
  perception: { name: "Perception", ability: "wis" },
  performance: { name: "Performance", ability: "cha" },
  persuasion: { name: "Persuasion", ability: "cha" },
  religion: { name: "Religion", ability: "int" },
  sleightOfHand: { name: "Sleight of Hand", ability: "dex" },
  stealth: { name: "Stealth", ability: "dex" },
  survival: { name: "Survival", ability: "wis" },
} as const satisfies Record<string, { name: string; ability: Ability }>;
export type SkillId = keyof typeof SKILLS;
export const SKILL_IDS = Object.keys(SKILLS) as SkillId[];

// ---------- content ----------

export interface ItemGrant {
  name: string;
  quantity: number;
}
export interface EquipmentOption {
  label: string;
  items: ItemGrant[];
  gp: number;
}

export interface ClassFeature {
  id: string;
  name: string;
  level: number;
  text: string;
}

export interface Subclass {
  id: string;
  name: string;
  description: string;
  features: ClassFeature[];
}

export interface ProgressionRow {
  level: number;
  proficiencyBonus: number;
  features: string[];
  spellSlots?: number[];
  columns: Record<string, string>;
}

export interface ClassDef {
  id: string;
  name: string;
  primaryAbility: string;
  hitDie: number;
  savingThrows: Ability[];
  skills: { choose: number; from: SkillId[] };
  weaponText: string;
  weapons: { simple: boolean; martial: boolean; martialWithProperty: string[] | null };
  toolText: string | null;
  armorText: string;
  armor: { light: boolean; medium: boolean; heavy: boolean; shield: boolean };
  startingEquipment: EquipmentOption[];
  startingEquipmentText: string;
  progression: ProgressionRow[];
  features: ClassFeature[];
  subclasses: Subclass[];
  options: { id: string; name: string; intro: string; items: { id: string; name: string; text: string }[] }[];
  spellList: Record<string, string[]>;
}

export interface SpeciesTrait {
  name: string;
  text: string;
}
export interface SpeciesDef {
  id: string;
  name: string;
  creatureType: string;
  sizeText: string;
  sizes: ("medium" | "small")[];
  speed: number;
  darkvision: number | null;
  traits: SpeciesTrait[];
}

export interface BackgroundDef {
  id: string;
  name: string;
  abilityOptions: Ability[];
  feat: { id: string; name: string; option: string | null };
  skills: SkillId[];
  tool: string;
  equipment: EquipmentOption[];
  equipmentText: string;
}

export interface FeatDef {
  id: string;
  name: string;
  category: "origin" | "general" | "fighting-style" | "epic-boon";
  prerequisite: string | null;
  repeatable: boolean;
  text: string;
}

export interface WeaponDef {
  id: string;
  name: string;
  category: "simple" | "martial";
  kind: "melee" | "ranged";
  damage: string;
  damageType: string | null;
  properties: string[];
  propertiesText: string;
  range: { normal: number; long: number } | null;
  versatileDamage: string | null;
  mastery: string;
  weight: string;
  cost: string;
}

export interface ArmorDef {
  id: string;
  name: string;
  category: "light" | "medium" | "heavy" | "shield";
  baseAc: number;
  addDex: boolean;
  maxDex: number | null;
  strength: number | null;
  stealthDisadvantage: boolean;
  weight: string;
  cost: string;
}

export interface GearDef {
  id: string;
  name: string;
  kind: "gear" | "tool";
  cost: string;
  text: string;
}

export interface SpellDef {
  id: string;
  name: string;
  level: number;
  school: string;
  classes: string[];
  castingTime: string | null;
  ritual: boolean;
  range: string | null;
  components: string | null;
  material: string | null;
  duration: string | null;
  concentration: boolean;
  scales: boolean;
  description: string;
}

export interface ContentPack {
  id: string;
  ruleset: string;
  name: string;
  version: string;
  license: string;
  licenseUrl: string;
  attribution: string;
  source: string;
}

export interface Content {
  pack: ContentPack;
  classes: ClassDef[];
  species: SpeciesDef[];
  backgrounds: BackgroundDef[];
  feats: FeatDef[];
  weapons: WeaponDef[];
  armor: ArmorDef[];
  gear: GearDef[];
  rulesText: { mastery: { id: string; name: string; text: string }[]; properties: { id: string; name: string; text: string }[] };
  /** Spells are large, so they load separately. Missing until loaded. */
  spells?: SpellDef[];
}

// ---------- character ----------

export type AbilityScores = Record<Ability, number>;

export interface MagicInitiateChoice {
  list: "cleric" | "druid" | "wizard";
  ability: Ability;
  cantrips: string[];
  spell: string | null;
}

export interface FeatChoice {
  /** Feat id from the content pack. */
  id: string;
  /** Where the feat came from, for example "background", "species", "class:fighter:1" or "asi:4". */
  source: string;
  /** Ability Score Improvement increases, or other per-feat ability choices. */
  abilityIncreases?: Partial<AbilityScores>;
  magicInitiate?: MagicInitiateChoice;
  /** Skilled: three skills (tool picks are kept as free text in `notes`). */
  skills?: SkillId[];
  notes?: string;
}

export interface ClassEntry {
  id: string;
  level: number;
  subclass: string | null;
  skills: SkillId[];
  expertise: SkillId[];
  /**
   * Rolled hit points by level. For the first class, index 0 is level 2 (level 1 is always the maximum);
   * for classes added by multiclassing, index 0 is that class's level 1. Missing entries use the fixed average.
   */
  hitPointRolls: (number | null)[];
  /** Named class choices: "divineOrder", "primalOrder", "landType", "elementalAffinity". */
  choices: Record<string, string>;
  weaponMasteries: string[];
  /** Picks from the class's option lists: Eldritch Invocations, Metamagic. Missing on older files. */
  options?: string[];
}

export interface InventoryItem {
  id: string;
  /** Link to content, when the item is a known weapon, armor piece or gear. */
  ref: { kind: "weapon" | "armor" | "gear"; id: string } | null;
  name: string;
  quantity: number;
  equipped: boolean;
  attuned?: boolean;
  notes?: string;
}

export interface Currency {
  cp: number;
  sp: number;
  ep: number;
  gp: number;
  pp: number;
}

export interface PlayState {
  hp: number;
  tempHp: number;
  deathSaves: { successes: number; failures: number };
  hitDiceSpent: number;
  /** Spent Hit Point Dice by die size ("8", "10"), for characters with more than one kind. */
  hitDiceSpentByDie?: Record<string, number>;
  /** Expended spell slots by slot level (index 0 = level 1). */
  slotsSpent: number[];
  pactSlotsSpent: number;
  /** Expended uses of limited resources, by resource id. */
  resourcesSpent: Record<string, number>;
  conditions: string[];
  exhaustion: number;
  heroicInspiration: boolean;
  concentratingOn: string | null;
}

/** What a homebrew bonus changes. Scores use "ability:str"; one save "save:dex"; one skill "skill:stealth". */
export type BonusTarget =
  | "ac"
  | "saves"
  | `save:${Ability}`
  | `ability:${Ability}`
  | `skill:${SkillId}`
  | "initiative"
  | "speed"
  | "hpMax"
  | "attack"
  | "spellDc"
  | "spellAttack";

export interface HomebrewBonus {
  id: string;
  /** Shown in explanations, for example "Ring of Protection". */
  label: string;
  target: BonusTarget;
  value: number;
  /** Ability scores only: "becomes at least" the value, like Gauntlets of Ogre Power, instead of adding it. */
  setMinimum?: boolean;
  /** Counts only while this inventory item is equipped. */
  itemId?: string | null;
}

export interface HomebrewFeature {
  id: string;
  name: string;
  /** Where it comes from, shown as its group: "Feat", "Magic item", "Boon", "Trait". */
  kind: string;
  text: string;
  uses: { max: number; reset: "long" | "short" } | null;
}

export interface HomebrewAttack {
  id: string;
  name: string;
  /** "spell" uses the spellcasting ability; "none" adds no ability modifier. */
  ability: Ability | "spell" | "none";
  proficient: boolean;
  /** Extra to-hit bonus, for example a +1 weapon. */
  toHitBonus: number;
  /** Dice without the modifier, for example "1d8" or "2d6+1". */
  damage: string;
  /** Add the ability modifier to damage. */
  addModifier: boolean;
  damageType: string;
  range: string;
  notes: string;
}

export interface HomebrewSubclassFeature {
  id: string;
  /** Class level that grants it. */
  level: number;
  name: string;
  text: string;
  uses: { max: number; reset: "long" | "short" } | null;
}

export interface HomebrewSubclass {
  /** Starts with "hb-" so it never collides with a content pack subclass. */
  id: string;
  classId: string;
  name: string;
  description: string;
  features: HomebrewSubclassFeature[];
}

/** A species the player makes up: the SRD's shape, without the special choices some SRD species offer. */
export interface HomebrewSpecies {
  /** Starts with "hb-" so it never collides with a content pack species. */
  id: string;
  name: string;
  /** "Humanoid", "Fey"… */
  creatureType: string;
  sizes: ("medium" | "small")[];
  /** Feet. */
  speed: number;
  /** Feet, or null for none. */
  darkvision: number | null;
  traits: SpeciesTrait[];
}

export interface Homebrew {
  features: HomebrewFeature[];
  attacks: HomebrewAttack[];
  bonuses: HomebrewBonus[];
  /** Missing on files saved before homebrew subclasses. */
  subclasses?: HomebrewSubclass[];
  /** Missing on files saved before homebrew species. */
  species?: HomebrewSpecies[];
}

export interface Character {
  id: string;
  ruleset: "dnd5e-2024";
  /** 2 adds homebrew, class options and Mystic Arcanum. Version 1 files open unchanged. */
  schemaVersion: 1 | 2;
  createdAt: string;
  updatedAt: string;
  name: string;
  playerName: string;
  portrait: string | null;
  build: {
    abilityMethod: "standard" | "pointBuy" | "rolled" | "manual";
    baseAbilities: AbilityScores;
    species: {
      id: string;
      size: "medium" | "small";
      /** Lineage, legacy or ancestry option id, for species that have one. */
      option: string | null;
      /** Spellcasting ability for lineage spells. */
      spellAbility: Ability | null;
      /** Keen Senses (Elf) or Skillful (Human). */
      skill: SkillId | null;
    };
    background: {
      id: string;
      abilityIncreases: Partial<AbilityScores>;
    };
    classes: ClassEntry[];
    feats: FeatChoice[];
    languages: string;
    toolNotes: string;
  };
  spells: {
    cantrips: string[];
    prepared: string[];
    /** Warlock Mystic Arcanum: spell level ("6" to "9") to spell id. Missing on older files. */
    arcanum?: Record<string, string>;
    /**
     * Spells of spellcasting classes after the first, by class id. The first spellcasting class keeps using
     * `cantrips` and `prepared` above, so single-class characters are unchanged.
     */
    byClass?: Record<string, { cantrips: string[]; prepared: string[] }>;
  };
  inventory: InventoryItem[];
  currency: Currency;
  /** The player's own features, attacks and bonuses. Missing on version 1 files. */
  homebrew?: Homebrew;
  state: PlayState;
  notes: {
    appearance: string;
    personality: string;
    backstory: string;
    other: string;
  };
}
