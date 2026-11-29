/**
 * The DM's own creatures (homebrew): stat blocks the DM writes in the studio's library. A creature stores what the
 * DM typed (scores, a hit point formula, actions with an attack bonus and damage); everything else is worked out
 * when it is shown, as a stat block in the same shape as the SRD's monsters, so it searches, fights and rolls the
 * same way. Pure functions; the challenge rating table and sizes live in mechanics.ts.
 */
import { abilityMod } from "./derive.js";
import { CHALLENGE_RATINGS, CREATURE_DICE, CREATURE_SIZES } from "./mechanics.js";
import type { MonsterDef, MonsterSection } from "./monsters.js";
import { ABILITIES, ABILITY_NAMES, type Ability } from "./types.js";

/** Monster ids of the DM's own creatures start with this, so they never clash with an SRD monster's id. */
export const HOMEBREW_PREFIX = "home:";

export const CREATURE_SECTIONS = ["Traits", "Actions", "Bonus Actions", "Reactions"] as const;
export type CreatureSection = (typeof CREATURE_SECTIONS)[number];

export const CREATURE_ACTIONS_MAX = 12;
export const CREATURES_MAX = 500;
const TEXT_MAX = 1000;

export interface CreatureAction {
  section: CreatureSection;
  name: string;
  /** An attack's bonus to hit, or null when the action makes no attack roll. */
  attack: number | null;
  /** Damage dice on a hit or a failed save ("1d8+3"), or null. */
  damage: string | null;
  /** The rest of the action in the DM's words: reach, damage type, what happens. */
  text: string;
}

export interface HomebrewCreature {
  id: string;
  name: string;
  size: (typeof CREATURE_SIZES)[number];
  /** "Humanoid", "Fiend (Demon)"… */
  type: string;
  alignment: string;
  /** A challenge rating in CHALLENGE_RATINGS: sets XP and the proficiency bonus for saves. */
  cr: string;
  ac: number;
  /** Hit dice, such as "4d8+4"; the average is worked out from it. */
  hp: string;
  initiative: number;
  speed: string;
  abilities: Record<Ability, number>;
  /** Saving throws the creature adds its proficiency bonus to. */
  saves: Ability[];
  senses: string;
  languages: string;
  actions: CreatureAction[];
  updatedAt: string;
}

/** A creature as the DM starts writing it. */
export const blankCreature = (id: string): HomebrewCreature => ({
  id,
  name: "",
  size: "Medium",
  type: "Humanoid",
  alignment: "Neutral",
  cr: "1",
  ac: 12,
  hp: "4d8+4",
  initiative: 0,
  speed: "30 ft.",
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  saves: [],
  senses: "",
  languages: "",
  actions: [],
  updatedAt: new Date().toISOString(),
});

/** One term of dice and a modifier: "4d8+4", "2d6 - 1", "1d12". */
export function readDice(text: string): { count: number; die: number; bonus: number } | null {
  const m = /^(\d{1,2})d(\d{1,2})(?:([+-])(\d{1,3}))?$/.exec(text.replace(/\s+/g, "").replace(/[−–]/g, "-"));
  if (!m) return null;
  const count = Number(m[1]);
  const die = Number(m[2]);
  if (count < 1 || !(CREATURE_DICE as readonly number[]).includes(die)) return null;
  return { count, die, bonus: m[3] ? Number(`${m[3]}${m[4]}`) : 0 };
}

/** The dice as the stat block prints them: "4d8 + 4". */
const printDice = (d: { count: number; die: number; bonus: number }) => `${d.count}d${d.die}${d.bonus ? ` ${d.bonus > 0 ? "+" : "-"} ${Math.abs(d.bonus)}` : ""}`;

/** The dice as they are stored: "4d8+4". */
const compactDice = (d: { count: number; die: number; bonus: number }) => `${d.count}d${d.die}${d.bonus ? `${d.bonus > 0 ? "+" : ""}${d.bonus}` : ""}`;

/** The average of some dice, rounded down, at least 1. */
export const diceAverage = (d: { count: number; die: number; bonus: number }) => Math.max(1, Math.floor((d.count * (d.die + 1)) / 2) + d.bonus);

const whole = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * Checks a creature the DM wrote. Returns the cleaned creature, or every problem in plain words so the form can
 * say what to fix. Text is trimmed and cut to its limit; numbers must be whole and within bounds.
 */
export function checkCreature(raw: unknown): { creature: HomebrewCreature; problems: [] } | { creature: null; problems: string[] } {
  const problems: string[] = [];
  if (!isRecord(raw)) return { creature: null, problems: ["That isn't a creature."] };
  const id = typeof raw.id === "string" && /^[\w-]{1,64}$/.test(raw.id) ? raw.id : null;
  if (!id) problems.push("The creature has no valid id.");
  const name = text(raw.name, 60);
  if (!name) problems.push("Give the creature a name.");
  const size = (CREATURE_SIZES as readonly unknown[]).includes(raw.size) ? (raw.size as HomebrewCreature["size"]) : null;
  if (!size) problems.push(`Choose a size: ${CREATURE_SIZES.join(", ")}.`);
  const cr = typeof raw.cr === "string" && Object.hasOwn(CHALLENGE_RATINGS, raw.cr) ? raw.cr : null;
  if (!cr) problems.push("Choose a challenge rating from 0 to 30.");
  const ac = whole(raw.ac, 1, 40);
  if (ac === null) problems.push("Armor class must be a whole number from 1 to 40.");
  const hpDice = typeof raw.hp === "string" ? readDice(raw.hp) : null;
  if (!hpDice) problems.push("Hit points need a dice formula such as 4d8+4 (up to 99 dice of d4, d6, d8, d10, d12 or d20).");
  const initiative = whole(raw.initiative, -10, 30);
  if (initiative === null) problems.push("The initiative bonus must be a whole number from −10 to +30.");
  const abilities = {} as Record<Ability, number>;
  const scores = isRecord(raw.abilities) ? raw.abilities : {};
  for (const a of ABILITIES) {
    const s = whole(scores[a], 1, 30);
    if (s === null) problems.push(`${ABILITY_NAMES[a]} must be a score from 1 to 30.`);
    abilities[a] = s ?? 10;
  }
  const saves = Array.isArray(raw.saves) ? ABILITIES.filter((a) => (raw.saves as unknown[]).includes(a)) : [];
  const rawActions = Array.isArray(raw.actions) ? raw.actions : [];
  if (rawActions.length > CREATURE_ACTIONS_MAX) problems.push(`A creature can have up to ${CREATURE_ACTIONS_MAX} traits and actions.`);
  const actions: CreatureAction[] = [];
  rawActions.slice(0, CREATURE_ACTIONS_MAX).forEach((a, i) => {
    const at = `Trait or action ${i + 1}`;
    if (!isRecord(a)) return void problems.push(`${at} couldn't be read.`);
    const actionName = text(a.name, 60);
    if (!actionName) problems.push(`${at} needs a name.`);
    const section = (CREATURE_SECTIONS as readonly unknown[]).includes(a.section) ? (a.section as CreatureSection) : null;
    if (!section) problems.push(`${actionName || at}: choose Traits, Actions, Bonus Actions or Reactions.`);
    const attack = a.attack === null || a.attack === undefined ? null : whole(a.attack, -10, 30);
    if (a.attack !== null && a.attack !== undefined && attack === null) problems.push(`${actionName || at}: the attack bonus must be a whole number from −10 to +30.`);
    const damageText = typeof a.damage === "string" ? a.damage.trim() : "";
    const damage = damageText ? readDice(damageText) : null;
    if (damageText && !damage) problems.push(`${actionName || at}: damage needs a dice formula such as 1d8+3.`);
    actions.push({ section: section ?? "Actions", name: actionName, attack, damage: damage ? compactDice(damage) : null, text: typeof a.text === "string" ? a.text.trim().slice(0, TEXT_MAX) : "" });
  });
  if (problems.length) return { creature: null, problems };
  return {
    creature: {
      id: id!,
      name,
      size: size!,
      type: text(raw.type, 60) || "Creature",
      alignment: text(raw.alignment, 40),
      cr: cr!,
      ac: ac!,
      hp: compactDice(hpDice!),
      initiative: initiative!,
      speed: text(raw.speed, 80) || "30 ft.",
      abilities,
      saves,
      senses: text(raw.senses, 160),
      languages: text(raw.languages, 160),
      actions,
      updatedAt: typeof raw.updatedAt === "string" && !Number.isNaN(Date.parse(raw.updatedAt)) ? raw.updatedAt : new Date().toISOString(),
    },
    problems: [],
  };
}

/** The DM's creatures from a file: the ones that check out, at most CREATURES_MAX, each id once. */
export function readCreatures(raw: unknown): HomebrewCreature[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<string, HomebrewCreature>();
  for (const r of raw) {
    const { creature } = checkCreature(r);
    if (creature && !out.has(creature.id) && out.size < CREATURES_MAX) out.set(creature.id, creature);
  }
  return [...out.values()];
}

const signed = (n: number) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);

/** An action's stat block text: "*Attack Roll:* +5. *Hit:* 7 (1d8 + 3) damage." and the DM's own words. */
export function actionText(a: CreatureAction): string {
  const dice = a.damage ? readDice(a.damage) : null;
  const parts = [
    a.attack !== null ? `*Attack Roll:* ${signed(a.attack)}.` : "",
    dice ? `${a.attack !== null ? "*Hit:* " : ""}${diceAverage(dice)} (${printDice(dice)}) damage.` : "",
    a.text,
  ];
  return parts.filter(Boolean).join(" ");
}

/** The id an encounter or a fight uses for one of the DM's creatures. */
export const homebrewMonsterId = (creatureId: string) => `${HOMEBREW_PREFIX}${creatureId}`;
/** The creature id inside a monster id, or null for an SRD monster. */
export const homebrewCreatureId = (monsterId: string | null | undefined) => (monsterId?.startsWith(HOMEBREW_PREFIX) ? monsterId.slice(HOMEBREW_PREFIX.length) : null);

/** A creature's stat block, in the same shape as the SRD's monsters: what the bestiary, encounters and fights use. */
export function creatureMonster(c: HomebrewCreature): MonsterDef {
  const { xp, pb } = CHALLENGE_RATINGS[c.cr] ?? CHALLENGE_RATINGS["0"]!;
  const hp = readDice(c.hp) ?? { count: 1, die: 8, bonus: 0 };
  const abilities = Object.fromEntries(
    ABILITIES.map((a) => {
      const mod = abilityMod(c.abilities[a]);
      return [a, { score: c.abilities[a], mod, save: mod + (c.saves.includes(a) ? pb : 0) }];
    }),
  ) as MonsterDef["abilities"];
  const sections: MonsterSection[] = CREATURE_SECTIONS.map((title) => ({ title, entries: c.actions.filter((a) => a.section === title).map((a) => ({ name: a.name, text: actionText(a) })) })).filter((s) => s.entries.length);
  return {
    id: homebrewMonsterId(c.id),
    name: c.name,
    size: c.size,
    type: c.type,
    alignment: c.alignment,
    ac: c.ac,
    hp: { average: diceAverage(hp), formula: printDice(hp) },
    speed: c.speed,
    initiative: { bonus: c.initiative, score: 10 + c.initiative },
    abilities,
    senses: c.senses,
    languages: c.languages,
    cr: c.cr,
    xp,
    pb,
    sections,
    own: c,
  };
}

/** Keeps the newer of two copies of each creature (by when it was last saved), adding those `from` has that `to` lacks. */
export function mergeCreatures(to: readonly HomebrewCreature[], from: readonly HomebrewCreature[]): HomebrewCreature[] {
  const out = new Map(to.map((c) => [c.id, c]));
  for (const c of from) {
    const had = out.get(c.id);
    if (!had || had.updatedAt < c.updatedAt) out.set(c.id, c);
  }
  return [...out.values()];
}
