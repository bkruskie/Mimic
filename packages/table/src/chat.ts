/**
 * Table chat (ADR 0010): what the DM, co-DMs and players say to each other during a game, beside the rolls.
 *
 * A line goes to everyone, or as a whisper to chosen players. Whispers always reach the DM's side too: the game lives
 * on the DM's computer, so the app says so rather than pretend otherwise. The DM and co-DMs may speak as someone else
 * (an NPC's name), describe a scene as narration, and emote; players may emote. Rolls stay in the roll log; chat
 * commands such as /r make a roll there (parseChatCommand says what a line asks for).
 *
 * The host keeps the last CHAT_KEEP lines on the campaign, so a player who reconnects sees the conversation, and each
 * viewer receives only the lines meant for them.
 */
import type { HostCampaign } from "./host.js";
import { placerName, type TemplatePlacer } from "./templates.js";

export const CHAT_TEXT_MAX = 500;
/** Lines the campaign keeps. */
export const CHAT_KEEP = 200;
/** Lines a player receives: the most recent of those meant for them. */
export const CHAT_SENT = 80;
/** The longest name the DM may speak as. */
export const CHAT_AS_MAX = 40;

/** Who a line is for: everyone (null), or a whisper to these players. The DM's side reads every line. */
export type ChatAudience = string[] | null;

export interface ChatLine {
  id: string;
  at: string;
  by: TemplatePlacer;
  byName: string;
  /** Spoken as someone else: an NPC's name. The DM's side only. */
  as?: string;
  text: string;
  /** "/em": an action, shown as "Wren grins". */
  emote?: true;
  /** "/desc": the DM's narration, shown without a name. The DM's side only. */
  desc?: true;
  /** A whisper's players; missing for a line to everyone. A whisper with no players goes to the DM's side alone. */
  to?: string[];
}

/** A line as a player receives it: names, never device identities. */
export interface PublicChatLine {
  id: string;
  at: string;
  /** Who it's from as it reads: the character's name, the DM's, or an NPC's. Empty for narration. */
  name: string;
  text: string;
  emote?: true;
  desc?: true;
  /** A whisper: who it went to, by name ("the DM" included). */
  whisper?: string[];
  /** This viewer said it. */
  mine: boolean;
}

// ---------- what a typed line asks for ----------

/** What a line typed into the chat box asks for. */
export type ChatCommand =
  | { kind: "say"; text: string }
  | { kind: "emote"; text: string }
  | { kind: "desc"; text: string }
  /** "/w Name text": a whisper to the person named; `name` as typed, matched by the app. */
  | { kind: "whisper"; name: string; text: string }
  /** "/r 1d20+5 Stealth": a roll; `secret` for "/gr", which goes to the DM's side only. */
  | { kind: "roll"; dice: string; label: string; secret: boolean }
  | { kind: "error"; message: string };

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Reads a typed line. Plain words are said to everyone. Commands: /r or /roll (a roll), /gr (a roll only the DM's side
 * sees), /w or /whisper (to one person by name; a name of two words is matched from the longest start that fits, by
 * the app), /em or /me (an action), /desc (narration, the DM's side only, checked by the caller).
 */
export function parseChatCommand(input: string): ChatCommand {
  const line = input.trim();
  if (!line) return { kind: "error", message: "Type something to say." };
  if (!line.startsWith("/")) return { kind: "say", text: clean(line).slice(0, CHAT_TEXT_MAX) };
  const [, cmd = "", rest = ""] = /^\/(\S+)\s*([\s\S]*)$/.exec(line) ?? [];
  const body = clean(rest);
  switch (cmd.toLowerCase()) {
    case "r":
    case "roll":
    case "gr":
    case "gmroll": {
      if (!body) return { kind: "error", message: "Add the dice after /r, for example /r 1d20+5." };
      // The dice run up to the first space that follows a complete term: "/r 2d6 + 3 fire" keeps "2d6 + 3".
      const m = /^([\dd+\-\s]+?)(?:\s+([^\d+\-\s].*))?$/i.exec(body);
      const dice = (m?.[1] ?? body).replace(/\s+/g, "");
      return { kind: "roll", dice, label: clean(m?.[2] ?? ""), secret: cmd.toLowerCase().startsWith("g") };
    }
    case "w":
    case "whisper": {
      const [name, ...words] = body.split(" ");
      if (!name || !words.length) return { kind: "error", message: "Write who to whisper to and what to say, for example /w Wren meet me upstairs." };
      return { kind: "whisper", name, text: words.join(" ").slice(0, CHAT_TEXT_MAX) };
    }
    case "em":
    case "me":
      return body ? { kind: "emote", text: body.slice(0, CHAT_TEXT_MAX) } : { kind: "error", message: "Write what you do after /em." };
    case "desc":
      return body ? { kind: "desc", text: body.slice(0, CHAT_TEXT_MAX) } : { kind: "error", message: "Write the description after /desc." };
    default:
      return { kind: "error", message: `There's no /${cmd} command. Try /r, /gr, /w, /em or /desc.` };
  }
}

/**
 * Who a whisper's name means, among the people one can whisper to: an exact name first (character or player, any
 * case), then the only name that starts with it. Null when nobody, or more than one, fits.
 */
export function whisperTarget<T extends { names: string[] }>(name: string, people: readonly T[]): T | null {
  const n = name.toLowerCase();
  const exact = people.filter((p) => p.names.some((x) => x.toLowerCase() === n || x.toLowerCase().split(" ")[0] === n));
  if (exact.length === 1) return exact[0]!;
  const starts = people.filter((p) => p.names.some((x) => x.toLowerCase().startsWith(n)));
  return starts.length === 1 ? starts[0]! : null;
}

// ---------- changes ----------

const touch = (c: HostCampaign): HostCampaign => ({ ...c, updatedAt: new Date().toISOString() });

/**
 * Adds a line. The words are tidied and cut to length; a whisper's players must be in the game; only the DM's side may
 * speak as someone else or narrate. Null when there's nothing to say or the sender may not say it.
 */
export function sayInChat(
  c: HostCampaign,
  by: TemplatePlacer,
  line: { text: string; to?: ChatAudience; as?: string | null; emote?: boolean; desc?: boolean },
  newId: () => string,
): HostCampaign | null {
  const text = typeof line.text === "string" ? clean(line.text).slice(0, CHAT_TEXT_MAX) : "";
  if (!text) return null;
  const dmSide = by.kind !== "member";
  if (!dmSide && (line.as || line.desc)) return null;
  const to = line.to ?? null;
  if (to && (!Array.isArray(to) || to.length > 20 || !to.every((id) => typeof id === "string" && c.members[id]))) return null;
  const byName = placerName(c, by);
  if (!byName) return null;
  const as = dmSide && typeof line.as === "string" ? clean(line.as).slice(0, CHAT_AS_MAX) : "";
  const made: ChatLine = {
    id: newId(),
    at: new Date().toISOString(),
    by,
    byName,
    ...(as ? { as } : {}),
    text,
    ...(line.emote && !line.desc ? { emote: true as const } : {}),
    ...(dmSide && line.desc ? { desc: true as const } : {}),
    ...(to ? { to: [...new Set(to)] } : {}),
  };
  return touch({ ...c, chat: [...(c.chat ?? []), made].slice(-CHAT_KEEP) });
}

/** Whether a member may read a line: lines to everyone, whispers to them, and their own. */
const reads = (l: ChatLine, viewer: string) => !l.to || l.to.includes(viewer) || (l.by.kind === "member" && l.by.id === viewer);

/** Who a whisper went to, by name, as its readers see it. */
function whisperNames(c: Pick<HostCampaign, "members" | "dmName">, l: ChatLine): string[] {
  const players = (l.to ?? []).map((id) => c.members[id]).map((m) => (m ? m.character?.name?.trim() || m.playerName : "someone who left"));
  return [...players, c.dmName?.trim() || "the DM"];
}

/** The lines a player receives. */
export function publicChat(c: HostCampaign, viewer: string): PublicChatLine[] {
  return (c.chat ?? [])
    .filter((l) => reads(l, viewer))
    .slice(-CHAT_SENT)
    .map((l) => ({
      id: l.id,
      at: l.at,
      name: l.desc ? "" : l.as || l.byName,
      text: l.text,
      ...(l.emote ? { emote: true as const } : {}),
      ...(l.desc ? { desc: true as const } : {}),
      ...(l.to ? { whisper: whisperNames(c, l) } : {}),
      mine: l.by.kind === "member" && l.by.id === viewer,
    }));
}

/** Every line, for the DM's side, as the same shape: whisper names and who spoke as whom. */
export function dmChat(c: Pick<HostCampaign, "chat" | "members" | "dmName">, me: TemplatePlacer): (PublicChatLine & { realName?: string })[] {
  return (c.chat ?? []).map((l) => ({
    id: l.id,
    at: l.at,
    name: l.desc ? "" : l.as || l.byName,
    ...(l.as ? { realName: l.byName } : {}),
    text: l.text,
    ...(l.emote ? { emote: true as const } : {}),
    ...(l.desc ? { desc: true as const } : {}),
    ...(l.to ? { whisper: whisperNames(c, l) } : {}),
    mine: l.by.kind === me.kind && (me.kind === "dm" || (l.by as { id: string }).id === (me as { id: string }).id),
  }));
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function isPublicChatLine(x: unknown): x is PublicChatLine {
  return (
    isRecord(x) &&
    typeof x.id === "string" &&
    typeof x.at === "string" &&
    typeof x.name === "string" &&
    typeof x.text === "string" &&
    typeof x.mine === "boolean" &&
    (x.whisper === undefined || (Array.isArray(x.whisper) && x.whisper.every((n) => typeof n === "string")))
  );
}

// ---------- macros ----------

/** A macro: chat lines and commands run in order with one tap, such as "/r 1d20+5 Longsword" then "/r 1d8+3 Slashing". */
export interface ChatMacro {
  id: string;
  name: string;
  /** One line or command per line. */
  text: string;
}
export const MACRO_NAME_MAX = 30;
export const MACRO_TEXT_MAX = 1000;
export const MACRO_LINES_MAX = 10;
export const MACROS_MAX = 40;

/** A macro as it arrives (from a backup or a device's storage), tidied, or null when it isn't one. */
export function parseMacro(raw: unknown): ChatMacro | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || raw.id.length > 64 || typeof raw.name !== "string" || typeof raw.text !== "string") return null;
  const name = clean(raw.name).slice(0, MACRO_NAME_MAX);
  const text = macroLines(raw.text).join("\n");
  return name && text ? { id: raw.id, name, text } : null;
}

/** A macro's lines, as run: blank lines dropped, at most MACRO_LINES_MAX. */
export function macroLines(text: string): string[] {
  return text
    .slice(0, MACRO_TEXT_MAX)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, MACRO_LINES_MAX);
}

/** Adds a macro or replaces the one with its id, in a list. */
export function saveMacro(list: readonly ChatMacro[], m: ChatMacro): ChatMacro[] {
  const ok = parseMacro(m);
  if (!ok) return [...list];
  return list.some((x) => x.id === ok.id) ? list.map((x) => (x.id === ok.id ? ok : x)) : [...list, ok].slice(0, MACROS_MAX);
}

/** The campaign's macros, for the DM's side: kept with the campaign and in its backups. */
export function setCampaignMacros(c: HostCampaign, macros: readonly ChatMacro[]): HostCampaign {
  return touch({ ...c, macros: macros.map(parseMacro).filter((m): m is ChatMacro => m !== null).slice(0, MACROS_MAX) });
}

// ---------- random tables ----------

/**
 * A random table the DM rolls on from the chat: random encounters, weather, loot, or a deck of cards when drawn
 * without repeats (each entry comes up once until the table is shuffled). Prepared, so kept in backups. DM-only.
 */
export interface RandomTable {
  id: string;
  name: string;
  entries: string[];
  /** Like a deck of cards: an entry drawn isn't drawn again until shuffled. */
  noRepeats?: true;
  /** With noRepeats: the entries drawn so far, by index. */
  drawn?: number[];
}
export const TABLE_ENTRIES_MAX = 100;
export const TABLE_ENTRY_MAX = 200;
export const TABLES_MAX = 40;

export function parseRandomTable(raw: unknown): RandomTable | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || raw.id.length > 64 || typeof raw.name !== "string" || !Array.isArray(raw.entries)) return null;
  const name = clean(raw.name).slice(0, MACRO_NAME_MAX);
  const entries = raw.entries.filter((e): e is string => typeof e === "string").map((e) => clean(e).slice(0, TABLE_ENTRY_MAX)).filter(Boolean).slice(0, TABLE_ENTRIES_MAX);
  if (!name || !entries.length) return null;
  const drawn = raw.noRepeats === true && Array.isArray(raw.drawn) ? [...new Set(raw.drawn.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < entries.length))] : [];
  return { id: raw.id, name, entries, ...(raw.noRepeats === true ? { noRepeats: true as const, drawn } : {}) };
}

/** The campaign's random tables, tidied. */
export function setRandomTables(c: HostCampaign, tables: readonly RandomTable[]): HostCampaign {
  return touch({ ...c, randomTables: tables.map(parseRandomTable).filter((t): t is RandomTable => t !== null).slice(0, TABLES_MAX) });
}

/**
 * Rolls on a table (`pick` in [0, 1), from the caller's dice) and says the result in the chat: to everyone, or to the
 * DM's side only. A table without repeats skips what's been drawn; when everything has been, it says so and draws
 * nothing. Null when the table is gone.
 */
export function rollOnTable(c: HostCampaign, tableId: string, pick: number, secret: boolean, newId: () => string): { campaign: HostCampaign; entry: string | null } | null {
  const t = (c.randomTables ?? []).find((x) => x.id === tableId);
  if (!t) return null;
  const left = t.entries.map((_, i) => i).filter((i) => !t.noRepeats || !(t.drawn ?? []).includes(i));
  if (!left.length) {
    const told = sayInChat(c, { kind: "dm" }, { text: `${t.name}: every card has been drawn. Shuffle to start again.`, to: [], desc: true }, newId) ?? c;
    return { campaign: told, entry: null };
  }
  const i = left[Math.min(left.length - 1, Math.floor(pick * left.length))]!;
  const entry = t.entries[i]!;
  const tables = (c.randomTables ?? []).map((x) => (x.id === tableId && x.noRepeats ? { ...x, drawn: [...(x.drawn ?? []), i] } : x));
  const said = sayInChat({ ...c, randomTables: tables }, { kind: "dm" }, { text: `${t.name}: ${entry}`, to: secret ? [] : null, desc: true }, newId) ?? { ...c, randomTables: tables };
  return { campaign: touch(said), entry };
}

/** Puts every drawn entry back. */
export function shuffleTable(c: HostCampaign, tableId: string): HostCampaign {
  return touch({ ...c, randomTables: (c.randomTables ?? []).map((x) => (x.id === tableId && x.noRepeats ? { ...x, drawn: [] } : x)) });
}
