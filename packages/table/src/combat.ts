/**
 * Initiative and turns. The DM's host keeps the whole order, including hidden creatures; players and the table
 * display get only what they may see. Pure functions over the campaign, like the rest of the host.
 */
import { CONDITIONS } from "@mimicbox/ruleset-dnd5e";
import type { HostCampaign } from "./host.js";

export interface Combatant {
  id: string;
  name: string;
  /** null until rolled or entered. */
  initiative: number | null;
  /** Player characters point at the member who controls them. */
  memberId: string | null;
  /** Hidden creatures are in the DM's order only. */
  hidden: boolean;
  /** DM-only hit points for creatures; player characters' HP live on their sheets. */
  hp: { current: number; max: number } | null;
  /** The creature's token on the map, when it has one. Player characters use their own token. */
  tokenId?: string | null;
  /** The SRD monster it was added from, for its stat block. DM-only, like its AC. */
  monsterId?: string | null;
  ac?: number | null;
  /** Creatures only: their conditions. Player characters' conditions live on their sheets (characterConditions). */
  conditions?: CreatureCondition[];
}

/**
 * A condition on a creature. A duration is kept as the round whose end of the creature's turn removes it, so the
 * rounds left are derived (`conditionRoundsLeft`) and stepping back a turn can never count a round twice.
 */
export interface CreatureCondition {
  /** One of the ruleset's CONDITIONS. */
  name: string;
  /** null: until the DM removes it. Otherwise it ends when the creature's turn ends in this round. */
  endsRound: number | null;
}

/** The longest duration the DM can set: ten minutes of rounds. */
export const CONDITION_ROUNDS_MAX = 100;

export const isCondition = (x: unknown): x is string => typeof x === "string" && (CONDITIONS as readonly string[]).includes(x);

export interface Combat {
  round: number;
  /** The combatant whose turn it is, or null before the first turn. */
  turnId: string | null;
  combatants: Combatant[];
}

/** What players and the display see of a combat. */
export interface PublicCombat {
  round: number;
  /** null while a hidden creature is acting, so players can't tell it exists. */
  turnId: string | null;
  /**
   * `conditions` only for creatures that have some: names, never durations, which stay with the DM. Such a creature's
   * `tokenId` comes with them, so the map can mark its token, but only to a viewer who already receives that token.
   */
  order: { id: string; name: string; initiative: number | null; memberId: string | null; conditions?: string[]; tokenId?: string }[];
}

/** Creatures' hit points by their token, for the DM's map: those in the fight with a token and hit points. */
export function tokenHealth(combat: Combat | null): Map<string, { hp: number; max: number }> {
  const out = new Map<string, { hp: number; max: number }>();
  for (const c of combat?.combatants ?? []) if (c.tokenId && c.hp && c.hp.max > 0) out.set(c.tokenId, { hp: c.hp.current, max: c.hp.max });
  return out;
}

/** Highest initiative first; ties keep the order they were added; unrolled combatants wait at the end. */
export function initiativeOrder(combatants: Combatant[]): Combatant[] {
  return combatants
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (b.c.initiative ?? -Infinity) - (a.c.initiative ?? -Infinity) || a.i - b.i)
    .map((x) => x.c);
}

const touch = (c: HostCampaign): HostCampaign => ({ ...c, updatedAt: new Date().toISOString() });
const withCombat = (c: HostCampaign, combat: Combat | null): HostCampaign => touch({ ...c, combat });

/** Starts a combat with every party member who has shared a character. */
export function startCombat(campaign: HostCampaign, newId: () => string): HostCampaign {
  const combatants: Combatant[] = Object.values(campaign.members)
    .filter((m) => m.character)
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
    .map((m) => ({ id: newId(), name: m.character!.name, initiative: null, memberId: m.userId, hidden: false, hp: null }));
  return withCombat(campaign, { round: 1, turnId: null, combatants });
}

export function endCombat(campaign: HostCampaign): HostCampaign {
  return withCombat(campaign, null);
}

export function addCombatant(campaign: HostCampaign, c: Omit<Combatant, "memberId">): HostCampaign {
  if (!campaign.combat) return campaign;
  return withCombat(campaign, { ...campaign.combat, combatants: [...campaign.combat.combatants, { ...c, memberId: null }] });
}

export function updateCombatant(campaign: HostCampaign, id: string, patch: Partial<Omit<Combatant, "id" | "memberId">>): HostCampaign {
  if (!campaign.combat) return campaign;
  return withCombat(campaign, { ...campaign.combat, combatants: campaign.combat.combatants.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
}

export function removeCombatant(campaign: HostCampaign, id: string): HostCampaign {
  const combat = campaign.combat;
  if (!combat) return campaign;
  let turnId = combat.turnId;
  if (turnId === id) {
    // Hand the turn to whoever comes next.
    const order = initiativeOrder(combat.combatants);
    const i = order.findIndex((c) => c.id === id);
    turnId = order.length > 1 ? order[(i + 1) % order.length]!.id : null;
  }
  return withCombat(campaign, { ...combat, turnId, combatants: combat.combatants.filter((c) => c.id !== id) });
}

/**
 * Moves to the next turn in initiative order, starting a new round after the last combatant. The creature whose
 * turn ends loses the conditions whose time ran out this round.
 */
export function nextTurn(campaign: HostCampaign): HostCampaign {
  const combat = campaign.combat;
  if (!combat || combat.combatants.length === 0) return campaign;
  const order = initiativeOrder(combat.combatants);
  if (combat.turnId === null) return withCombat(campaign, { ...combat, turnId: order[0]!.id });
  const i = order.findIndex((c) => c.id === combat.turnId);
  const wraps = i === -1 || i === order.length - 1;
  const combatants = combat.combatants.map((c) => (c.id === combat.turnId && c.conditions?.length ? { ...c, conditions: c.conditions.filter((x) => !expiresNow(x, combat.round)) } : c));
  return withCombat(campaign, { ...combat, combatants, round: wraps ? combat.round + 1 : combat.round, turnId: order[wraps ? 0 : i + 1]!.id });
}

/** Whether a condition ends as its creature's turn ends in this round. Late ones (a turn skipped) end too. */
const expiresNow = (x: CreatureCondition, round: number) => x.endsRound !== null && x.endsRound <= round;

/** Conditions that end as this turn ends: the ones `nextTurn` would remove now. */
export function expiringConditions(combat: Combat): CreatureCondition[] {
  const acting = combat.combatants.find((c) => c.id === combat.turnId);
  return (acting?.conditions ?? []).filter((x) => expiresNow(x, combat.round));
}

/** Whether this combatant's turn has already ended in the current round. Its own turn, still running, hasn't. */
function turnEnded(combat: Combat, id: string): boolean {
  if (combat.turnId === null) return false;
  const order = initiativeOrder(combat.combatants);
  const me = order.findIndex((c) => c.id === id);
  const now = order.findIndex((c) => c.id === combat.turnId);
  return me >= 0 && now >= 0 && me < now;
}

/**
 * How many of the creature's turns the condition still lasts: 1 means it ends when its next turn ends (or the turn
 * it is taking now). null for a condition with no duration.
 */
export function conditionRoundsLeft(combat: Combat, id: string, x: CreatureCondition): number | null {
  if (x.endsRound === null) return null;
  return Math.max(1, x.endsRound - combat.round + 1 - (turnEnded(combat, id) ? 1 : 0));
}

/**
 * Puts a condition on a creature, or changes how long it lasts: `rounds` of the creature's turns from now, or null
 * until removed. Player characters' conditions go to their sheets as effects instead, so they are refused here.
 */
export function setCreatureCondition(campaign: HostCampaign, id: string, name: string, rounds: number | null): HostCampaign {
  const combat = campaign.combat;
  const who = combat?.combatants.find((c) => c.id === id);
  if (!combat || !who || who.memberId || !isCondition(name)) return campaign;
  if (rounds !== null && !(Number.isInteger(rounds) && rounds >= 1 && rounds <= CONDITION_ROUNDS_MAX)) return campaign;
  const endsRound = rounds === null ? null : combat.round + rounds - 1 + (turnEnded(combat, id) ? 1 : 0);
  const old = who.conditions ?? [];
  if (old.some((x) => x.name === name && x.endsRound === endsRound)) return campaign;
  const conditions = old.some((x) => x.name === name) ? old.map((x) => (x.name === name ? { name, endsRound } : x)) : [...old, { name, endsRound }];
  return updateCombatant(campaign, id, { conditions });
}

export function removeCreatureCondition(campaign: HostCampaign, id: string, name: string): HostCampaign {
  const who = campaign.combat?.combatants.find((c) => c.id === id);
  if (!who?.conditions?.some((x) => x.name === name)) return campaign;
  return updateCombatant(campaign, id, { conditions: who.conditions.filter((x) => x.name !== name) });
}

/**
 * Steps back one turn, to correct a mistake. Durations are kept as the round they end in, so stepping back shows
 * the rounds left as they were on that turn, and moving forward again counts each creature's turn once. A
 * condition that already ran out stays gone: the DM puts it back if it was removed too soon.
 */
export function previousTurn(campaign: HostCampaign): HostCampaign {
  const combat = campaign.combat;
  if (!combat || combat.turnId === null) return campaign;
  const order = initiativeOrder(combat.combatants);
  const i = order.findIndex((c) => c.id === combat.turnId);
  if (i <= 0) {
    if (combat.round <= 1) return withCombat(campaign, { ...combat, turnId: null });
    return withCombat(campaign, { ...combat, round: combat.round - 1, turnId: order.at(-1)!.id });
  }
  return withCombat(campaign, { ...combat, turnId: order[i - 1]!.id });
}

/** A player sets the initiative of their own character only. Returns null when there is nothing to set. */
export function setMemberInitiative(campaign: HostCampaign, memberId: string, initiative: number): HostCampaign | null {
  const combat = campaign.combat;
  const own = combat?.combatants.find((c) => c.memberId === memberId);
  if (!combat || !own || own.initiative !== null) return null;
  return updateCombatant(campaign, own.id, { initiative });
}

/**
 * The turn order players and the display see. `tokens` are the ids of the map tokens this viewer receives: a creature
 * with conditions names its token only when it is one of them, so no one learns of a token they can't see.
 */
export function publicCombat(campaign: HostCampaign, tokens: ReadonlySet<string> = new Set()): PublicCombat | null {
  const combat = campaign.combat;
  if (!combat) return null;
  const visible = initiativeOrder(combat.combatants).filter((c) => !c.hidden);
  return {
    round: combat.round,
    turnId: visible.some((c) => c.id === combat.turnId) ? combat.turnId : null,
    order: visible.map((c) => ({
      id: c.id,
      name: c.name,
      initiative: c.initiative,
      memberId: c.memberId,
      ...(!c.memberId && c.conditions?.length ? { conditions: c.conditions.map((x) => x.name), ...(c.tokenId && tokens.has(c.tokenId) ? { tokenId: c.tokenId } : {}) } : {}),
    })),
  };
}

/** A character's conditions as the table names them: its conditions, then its exhaustion level ("Exhaustion 2"). */
export function characterConditions(state: { conditions: readonly string[]; exhaustion: number }): string[] {
  return state.exhaustion > 0 ? [...state.conditions, `Exhaustion ${state.exhaustion}`] : [...state.conditions];
}

/**
 * The conditions to mark on map tokens, by token id, for tokens that have some. A creature's come from its line in the
 * fight: the DM's whole fight, or the turn order players and the display already get. A party member's own token
 * shows their character's, from what the view already has of it: the character, or the party's summary of it.
 */
export function tokenConditions(
  tokens: readonly { id: string; memberId: string | null }[],
  fight: readonly { tokenId?: string | null; memberId: string | null; conditions?: readonly (string | CreatureCondition)[] }[] | null | undefined,
  characterOf: (memberId: string) => readonly string[] | null | undefined,
): Map<string, string[]> {
  const creatures = new Map<string, string[]>();
  for (const c of fight ?? []) {
    if (!c.memberId && c.tokenId && c.conditions?.length) creatures.set(c.tokenId, c.conditions.map((x) => (typeof x === "string" ? x : x.name)));
  }
  const out = new Map<string, string[]>();
  for (const t of tokens) {
    const names = t.memberId ? characterOf(t.memberId) : creatures.get(t.id);
    if (names?.length) out.set(t.id, [...names]);
  }
  return out;
}

/** A creature's conditions as the table reads them: "Prone, restrained". */
export function conditionList(names: readonly unknown[]): string {
  const text = (Array.isArray(names) ? names : []).filter((x): x is string => typeof x === "string").join(", ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The map token of whoever's turn it is: a player's own token, or the creature's linked token. */
export function actingTokenId(campaign: HostCampaign): string | null {
  const combat = campaign.combat;
  const acting = combat?.combatants.find((c) => c.id === combat.turnId);
  if (!acting) return null;
  const map = (campaign.maps ?? []).find((m) => m.id === campaign.activeMapId);
  if (!map) return null;
  if (acting.memberId) return map.tokens.find((t) => t.memberId === acting.memberId)?.id ?? null;
  return acting.tokenId && map.tokens.some((t) => t.id === acting.tokenId) ? acting.tokenId : null;
}

/** The DM's view (and a co-DM's) of a party member's conditions: from their character as last shared. */
export function memberConditions(campaign: Pick<HostCampaign, "members">, memberId: string): string[] | null {
  const character = campaign.members[memberId]?.character;
  return character ? characterConditions(character.state) : null;
}

/** Condition markers for the DM's maps (and a co-DM's): every creature's, hidden ones too, and the party's. */
export function campaignTokenConditions(campaign: Pick<HostCampaign, "members" | "combat">, tokens: readonly { id: string; memberId: string | null }[]): Map<string, string[]> {
  return tokenConditions(tokens, campaign.combat?.combatants, (id) => memberConditions(campaign, id));
}

/**
 * A fight from a campaign file: combatants checked field by field, players kept only if they are still in the
 * party, links to tokens that didn't survive dropped, and unknown or repeated conditions left out.
 */
export function readCombat(raw: unknown, ctx: { members: readonly string[]; tokens: readonly string[] }): Combat | null {
  const rec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const int = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
  if (!rec(raw) || !int(raw.round, 1, 100000) || !Array.isArray(raw.combatants)) return null;
  const round = raw.round;
  const seen = new Set<string>();
  const combatants: Combatant[] = raw.combatants.filter(rec).flatMap((c) => {
    if (typeof c.id !== "string" || c.id.length > 64 || seen.has(c.id) || typeof c.name !== "string" || !c.name.trim()) return [];
    const memberId = typeof c.memberId === "string" ? c.memberId : null;
    if (memberId && !ctx.members.includes(memberId)) return [];
    seen.add(c.id);
    const hp = !memberId && rec(c.hp) && int(c.hp.max, 1, 99999) && int(c.hp.current, 0, 99999) ? { current: Math.min(c.hp.current, c.hp.max), max: c.hp.max } : null;
    const names = new Set<string>();
    const conditions: CreatureCondition[] = memberId
      ? []
      : (Array.isArray(c.conditions) ? c.conditions : []).filter(rec).flatMap((x) => {
          if (!isCondition(x.name) || names.has(x.name)) return [];
          if (!(x.endsRound === null || int(x.endsRound, 1, round + CONDITION_ROUNDS_MAX))) return [];
          names.add(x.name);
          return [{ name: x.name, endsRound: x.endsRound as number | null }];
        });
    return [
      {
        id: c.id,
        name: c.name.slice(0, 60),
        initiative: int(c.initiative, -100, 100) ? c.initiative : null,
        memberId,
        hidden: !memberId && c.hidden === true,
        hp,
        ...(typeof c.tokenId === "string" && !memberId && ctx.tokens.includes(c.tokenId) ? { tokenId: c.tokenId } : {}),
        ...(typeof c.monsterId === "string" && c.monsterId.length <= 64 ? { monsterId: c.monsterId } : {}),
        ...(int(c.ac, 0, 99) ? { ac: c.ac } : {}),
        ...(conditions.length ? { conditions } : {}),
      },
    ];
  });
  return { round, turnId: combatants.some((c) => c.id === raw.turnId) ? (raw.turnId as string) : null, combatants };
}
