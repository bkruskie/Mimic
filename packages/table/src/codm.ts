/**
 * Co-DMs (ADR 0009): a second person who helps run the game from their own computer. The DM's host stays the one
 * authority. A co-DM joins with their own invite, on their own signalling room, receives the DM audience's view
 * (secrets included) and sends a fixed set of play commands, which go through the same checks, idempotency and
 * ordering as a player's. Prep, deleting, backups, invites and campaign settings stay with the DM.
 */
import type { Content } from "@mimicbox/ruleset-dnd5e";
import {
  CONDITION_ROUNDS_MAX,
  addCombatant,
  endCombat,
  isCondition,
  nextTurn,
  previousTurn,
  removeCombatant,
  removeCreatureCondition,
  setCreatureCondition,
  startCombat,
  updateCombatant,
  type Combatant,
} from "./combat.js";
import { parseEffect, type Effect } from "./effects.js";
import { columns, isGridless, rows } from "./grid.js";
import { activeMap, explore, isFigure, saveToken, setRevealed, type Figure, type MapScene } from "./map.js";
import { clearTemplates, parseTemplatePlacement, placeTemplate, removeTemplate, type TemplatePlacement } from "./templates.js";
import { CHAT_AS_MAX, CHAT_TEXT_MAX, sayInChat } from "./chat.js";
import { clearDrawings, parseDrawing, parsePingPoint, ping, placeDrawing, removeDrawing, type DrawingShape } from "./drawings.js";
import { PROTOCOL_VERSION, messageSize, type HostMessage, type SharedRoll } from "./protocol.js";
import { ROLL_LOG_LIMIT, SEEN_COMMANDS_LIMIT, setHandoutRevealed, type HostCampaign, type HostResult } from "./host.js";
import { applyChange, diffJson, parseChange, type Change, type Json } from "./patch.js";

/** A co-DM's own invite: a separate signalling room and key, so a player's link never opens it. */
export interface CoDmInvite {
  room: string;
  key: string;
}

export interface CoDm {
  /** The co-DM's device identity, from the link. */
  userId: string;
  name: string;
  joinedAt: string;
}

/** The DM's name as co-DMs see it, until the DM gives one. */
export const DEFAULT_DM_NAME = "the DM";
/** Largest message accepted from a co-DM. Commands are small; a reveal across a big map is the largest. */
export const MAX_CO_DM_MESSAGE_BYTES = 256 * 1024;
/** Most squares one reveal or hide may touch: every cell of the largest map. */
export const MAX_REVEAL_CELLS = 20000;
/** Largest view, or change to it, a co-DM's page accepts from the host. Pictures and tiles travel apart. */
export const MAX_CO_DM_VIEW_BYTES = 32 * 1024 * 1024;
/** Most creatures added to a fight at once, as the bestiary allows. */
export const MAX_ADD_AT_ONCE = 20;

/** The play actions a co-DM may take. Anything else is not a co-DM command and is ignored. */
export type CoDmCommand =
  | { c: "start-combat" }
  | { c: "end-combat" }
  | { c: "next-turn" }
  | { c: "previous-turn" }
  | { c: "combatant"; id: string; initiative?: number | null; hidden?: boolean; hp?: { current: number; max: number } | null }
  | { c: "add-combatants"; list: NewFighter[]; place: boolean }
  | { c: "remove-combatant"; id: string }
  /** A creature's condition: on for `rounds` of its turns (null until removed), or off. */
  | { c: "condition"; id: string; condition: string; on: true; rounds: number | null }
  | { c: "condition"; id: string; condition: string; on: false }
  | { c: "handout"; id: string; revealed: boolean }
  | { c: "roll"; roll: Pick<SharedRoll, "label" | "expression" | "total" | "breakdown" | "flag" | "visibility"> }
  | { c: "move"; mapId: string; tokenId: string; x: number; y: number }
  | { c: "reveal"; mapId: string; cells: { x: number; y: number }[]; revealed: boolean }
  | { c: "door"; mapId: string; x: number; y: number }
  | { c: "effect"; userId: string; effect: Effect }
  /** An area template on the map in play; with dmOnly, only the DM and co-DMs see it. */
  | { c: "template"; mapId: string; template: TemplatePlacement; dmOnly: boolean }
  /** Takes any template off the map in play. */
  | { c: "template-remove"; mapId: string; id: string }
  /** "Clear templates" on the map in play. */
  | { c: "templates-clear"; mapId: string }
  /** A line or note on the map in play; with dmOnly, only the DM and co-DMs see it. */
  | { c: "draw"; mapId: string; drawing: DrawingShape; dmOnly: boolean }
  /** Takes any drawing off the map in play, or with id null, every drawing. */
  | { c: "draw-remove"; mapId: string; id: string | null }
  /** A ping on the map in play. */
  | { c: "ping"; mapId: string; x: number; y: number; dmOnly: boolean }
  /** A line in the table chat, perhaps as an NPC, as narration or whispered (chat.ts). */
  | { c: "chat"; text: string; to: string[] | null; as: string | null; emote: boolean; desc: boolean };

/** A creature joining a fight. The host gives it its own id. */
export interface NewFighter {
  name: string;
  initiative: number | null;
  hidden: boolean;
  hp: { current: number; max: number } | null;
  monsterId?: string | null;
  ac?: number | null;
  /** The figure for its token, from its creature type. */
  figure?: Figure;
}

export type CoDmMessage =
  /** `patches`: the co-DM's page applies changes (codm-patch); without it the host sends the whole view each time. */
  | { t: "codm-hello"; v: number; invite: string; name: string; patches?: boolean }
  | { t: "codm"; v: number; commandId: string; command: CoDmCommand }
  /** The co-DM's page couldn't apply a change and asks for the whole view. */
  | { t: "codm-resync"; v: number };

/** What a co-DM receives of the campaign: everything the DM sees, except what gives access to the game. */
export type CoDmGame = Omit<HostCampaign, "room" | "key" | "seen" | "coDmInvite">;

export interface CoDmView {
  campaign: string;
  dmName: string;
  /** The co-DM's own name. */
  you: string;
  /** Party members connected now, by device identity. */
  connected: string[];
  game: CoDmGame;
}

export type CoDmHostMessage =
  | { t: "codm-welcome"; v: number; campaign: string; dmName: string }
  /** The whole view. `seq` numbers what the host sends each co-DM; missing from hosts before changes were sent. */
  | { t: "codm-state"; v: number; seq?: number; view: CoDmView }
  /** What changed since the view numbered `seq - 1`. */
  | { t: "codm-patch"; v: number; seq: number; change: Change }
  | Extract<HostMessage, { t: "denied" | "ack" | "image" | "tile" }>;

// ---------- the DM's side: inviting and ending access ----------

/** A new co-DM invite. Any earlier co-DM link stops working and co-DMs who joined with it lose access. */
export function inviteCoDm(c: HostCampaign, room: string, key: string): HostCampaign {
  return touch({ ...withoutCoDms(c), coDmInvite: { room, key } });
}

/** Ends co-DM access: the link stops working and every co-DM is dropped at once. */
export function revokeCoDm(c: HostCampaign): HostCampaign {
  return touch({ ...withoutCoDms(c), coDmInvite: null });
}

/** The DM's name as co-DMs see it ("hosted by …"). */
export function setDmName(c: HostCampaign, name: string): HostCampaign {
  return touch({ ...c, dmName: name.trim().slice(0, 60) });
}

/** Co-DMs who are connected now and still have access: the only devices the DM audience's view is sent to. */
export function coDmAudience(c: HostCampaign, connected: Iterable<string>): string[] {
  if (!c.coDmInvite) return [];
  return [...connected].filter((id) => c.coDms?.[id]);
}

/** The DM audience's view for one co-DM. Room keys, invite keys and command history never leave the DM's device. */
export function coDmView(c: HostCampaign, coDmId: string, connected: ReadonlySet<string>): CoDmView | null {
  const me = c.coDmInvite ? c.coDms?.[coDmId] : undefined;
  if (!me) return null;
  const game: CoDmGame = {
    id: c.id,
    name: c.name,
    members: Object.fromEntries(
      // Portraits stay behind: the studio doesn't show them, and they would make every update large.
      Object.entries(c.members).map(([id, m]) => [id, { ...m, character: m.character ? { ...m.character, portrait: null } : null }]),
    ),
    rolls: c.rolls,
    handouts: c.handouts ?? [],
    combat: c.combat ?? null,
    world: c.world ?? [],
    encounters: c.encounters ?? [],
    maps: c.maps ?? [],
    activeMapId: c.activeMapId ?? null,
    templates: c.templates ?? [],
    drawings: c.drawings ?? [],
    chat: c.chat ?? [],
    pings: c.pings ?? [],
    sessions: c.sessions ?? [],
    scenes: c.scenes ?? [],
    currentSceneId: c.currentSceneId ?? null,
    adventures: c.adventures ?? [],
    art: c.art ?? [],
    shownArtId: c.shownArtId ?? null,
    coDms: c.coDms ?? {},
    macros: c.macros ?? [],
    ...(c.xcardAt ? { xcardAt: c.xcardAt } : {}),
    randomTables: c.randomTables ?? [],
    dmName: c.dmName,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
  return { campaign: c.name, dmName: c.dmName || DEFAULT_DM_NAME, you: me.name, connected: [...connected].filter((id) => c.members[id]), game };
}

// ---------- sending co-DMs only what changed ----------

/** The view one co-DM holds, exactly as it travelled (JSON), and the number of the message that made it. */
export interface CoDmSent {
  seq: number;
  view: CoDmView;
}

/**
 * What to send one co-DM now. `last` is what the host sent them before (null after they joined, reconnected or
 * asked for the whole view). With `patches`, the message is what changed since then, unless that would be larger
 * than the whole view; otherwise the whole view. Null when nothing changed. The host keeps the returned `sent`.
 */
export function coDmUpdate(last: CoDmSent | null, view: CoDmView, patches: boolean): { msg: CoDmHostMessage | null; sent: CoDmSent } {
  const text = JSON.stringify(view);
  const now = JSON.parse(text) as CoDmView; // as the co-DM's page will hold it
  const seq = (last?.seq ?? 0) + 1;
  if (last) {
    const change = diffJson(last.view as unknown as Json, now as unknown as Json);
    if (!change) return { msg: null, sent: last };
    const patch = send<CoDmHostMessage & { v: number }>({ t: "codm-patch", seq, change });
    if (patches && JSON.stringify(patch).length < text.length) return { msg: patch, sent: { seq, view: now } };
  }
  return { msg: send<CoDmHostMessage & { v: number }>({ t: "codm-state", seq, view: now }), sent: { seq, view: now } };
}

/**
 * The co-DM's page applying a view or a change from the host. Returns the view it now holds, or null when the
 * change doesn't follow the last message it applied or doesn't fit: the page then asks for the whole view
 * (codm-resync) and keeps showing what it has until it comes.
 */
export function applyCoDmUpdate(have: CoDmSent | null, m: Extract<CoDmHostMessage, { t: "codm-state" | "codm-patch" }>): CoDmSent | null {
  if (m.t === "codm-state") return { seq: m.seq ?? 0, view: m.view };
  if (!have || m.seq !== have.seq + 1) return null;
  try {
    const view = applyChange(have.view as unknown as Json, m.change);
    return isCoDmView(view) && messageSize(view) <= MAX_CO_DM_VIEW_BYTES ? { seq: m.seq, view } : null;
  } catch {
    return null;
  }
}

// ---------- checking what arrives ----------

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;
const id = (x: unknown): x is string => typeof x === "string" && /^[\w-]{1,64}$/.test(x);
const int = (x: unknown, min: number, max: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= min && x <= max;
const coord = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 100000;
const hpOf = (x: unknown): { current: number; max: number } | null | undefined => {
  if (x === null) return null;
  if (!isRecord(x) || !int(x.current, 0, 99999) || !int(x.max, 1, 99999)) return undefined;
  return { current: Math.min(x.current, x.max), max: x.max };
};

function parseFighter(x: unknown): NewFighter | null {
  if (!isRecord(x) || !str(x.name, 60) || !x.name.trim() || typeof x.hidden !== "boolean") return null;
  if (!(x.initiative === null || int(x.initiative, -100, 100))) return null;
  const hp = hpOf(x.hp);
  if (hp === undefined) return null;
  if (x.monsterId !== undefined && x.monsterId !== null && !id(x.monsterId)) return null;
  if (x.ac !== undefined && x.ac !== null && !int(x.ac, 0, 99)) return null;
  if (x.figure !== undefined && !isFigure(x.figure)) return null;
  return { name: x.name.trim(), initiative: x.initiative as number | null, hidden: x.hidden, hp, monsterId: (x.monsterId as string | undefined) ?? null, ac: (x.ac as number | undefined) ?? null, ...(isFigure(x.figure) ? { figure: x.figure } : {}) };
}

function parseCommand(x: unknown): CoDmCommand | null {
  if (!isRecord(x)) return null;
  switch (x.c) {
    case "start-combat":
    case "end-combat":
    case "next-turn":
    case "previous-turn":
      return { c: x.c };
    case "combatant": {
      if (!id(x.id)) return null;
      const out: Extract<CoDmCommand, { c: "combatant" }> = { c: "combatant", id: x.id };
      if ("initiative" in x) {
        if (!(x.initiative === null || int(x.initiative, -100, 100))) return null;
        out.initiative = x.initiative as number | null;
      }
      if ("hidden" in x) {
        if (typeof x.hidden !== "boolean") return null;
        out.hidden = x.hidden;
      }
      if ("hp" in x) {
        const hp = hpOf(x.hp);
        if (hp === undefined) return null;
        out.hp = hp;
      }
      return out;
    }
    case "add-combatants": {
      if (!Array.isArray(x.list) || x.list.length === 0 || x.list.length > MAX_ADD_AT_ONCE || typeof x.place !== "boolean") return null;
      const list = x.list.map(parseFighter);
      return list.every((f): f is NewFighter => f !== null) ? { c: "add-combatants", list, place: x.place } : null;
    }
    case "remove-combatant":
      return id(x.id) ? { c: "remove-combatant", id: x.id } : null;
    case "condition":
      if (!id(x.id) || !isCondition(x.condition)) return null;
      if (x.on === false) return { c: "condition", id: x.id, condition: x.condition, on: false };
      if (x.on !== true || !(x.rounds === null || int(x.rounds, 1, CONDITION_ROUNDS_MAX))) return null;
      return { c: "condition", id: x.id, condition: x.condition, on: true, rounds: x.rounds as number | null };
    case "handout":
      return id(x.id) && typeof x.revealed === "boolean" ? { c: "handout", id: x.id, revealed: x.revealed } : null;
    case "roll": {
      const r = x.roll;
      if (!isRecord(r) || !str(r.label, 120) || !str(r.expression, 80) || !str(r.breakdown, 400) || typeof r.total !== "number" || !Number.isFinite(r.total)) return null;
      if (r.visibility !== "public" && r.visibility !== "dm") return null;
      const flag = r.flag === "crit" || r.flag === "fumble" ? r.flag : undefined;
      return { c: "roll", roll: { label: r.label, expression: r.expression, total: r.total, breakdown: r.breakdown, visibility: r.visibility, ...(flag ? { flag } : {}) } };
    }
    case "move":
      return id(x.mapId) && id(x.tokenId) && coord(x.x) && coord(x.y) ? { c: "move", mapId: x.mapId, tokenId: x.tokenId, x: x.x, y: x.y } : null;
    case "reveal": {
      if (!id(x.mapId) || typeof x.revealed !== "boolean" || !Array.isArray(x.cells) || x.cells.length > MAX_REVEAL_CELLS) return null;
      const cells = x.cells.map((p) => (isRecord(p) && int(p.x, 0, 10000) && int(p.y, 0, 10000) ? { x: p.x, y: p.y } : null));
      return cells.every((p): p is { x: number; y: number } => p !== null) ? { c: "reveal", mapId: x.mapId, cells, revealed: x.revealed } : null;
    }
    case "door":
      return id(x.mapId) && int(x.x, 0, 10000) && int(x.y, 0, 10000) ? { c: "door", mapId: x.mapId, x: x.x, y: x.y } : null;
    case "effect": {
      const effect = parseEffect(x.effect);
      return id(x.userId) && effect ? { c: "effect", userId: x.userId, effect } : null;
    }
    case "template": {
      const template = parseTemplatePlacement(x.template);
      return id(x.mapId) && template && typeof x.dmOnly === "boolean" ? { c: "template", mapId: x.mapId, template, dmOnly: x.dmOnly } : null;
    }
    case "template-remove":
      return id(x.mapId) && id(x.id) ? { c: "template-remove", mapId: x.mapId, id: x.id } : null;
    case "templates-clear":
      return id(x.mapId) ? { c: "templates-clear", mapId: x.mapId } : null;
    case "draw": {
      const drawing = parseDrawing(x.drawing);
      return id(x.mapId) && drawing && typeof x.dmOnly === "boolean" ? { c: "draw", mapId: x.mapId, drawing, dmOnly: x.dmOnly } : null;
    }
    case "draw-remove":
      return id(x.mapId) && (x.id === null || id(x.id)) ? { c: "draw-remove", mapId: x.mapId, id: x.id as string | null } : null;
    case "chat":
      return typeof x.text === "string" &&
        x.text.length <= CHAT_TEXT_MAX * 2 &&
        (x.to === null || (Array.isArray(x.to) && x.to.length <= 20 && x.to.every((t) => id(t)))) &&
        (x.as === null || (typeof x.as === "string" && x.as.length <= CHAT_AS_MAX * 2)) &&
        typeof x.emote === "boolean" &&
        typeof x.desc === "boolean"
        ? { c: "chat", text: x.text, to: x.to as string[] | null, as: x.as as string | null, emote: x.emote, desc: x.desc }
        : null;
    case "ping": {
      const p = parsePingPoint(x);
      return id(x.mapId) && p && typeof x.dmOnly === "boolean" ? { c: "ping", mapId: x.mapId, x: p.x, y: p.y, dmOnly: x.dmOnly } : null;
    }
    default:
      return null;
  }
}

/** Returns the message if it is a well-formed co-DM message, otherwise null. */
export function parseCoDmMessage(raw: unknown): CoDmMessage | null {
  if (!isRecord(raw) || typeof raw.v !== "number" || messageSize(raw) > MAX_CO_DM_MESSAGE_BYTES) return null;
  if (raw.t === "codm-hello") {
    return str(raw.invite, 100) && str(raw.name, 60)
      ? { t: "codm-hello", v: raw.v, invite: raw.invite, name: raw.name.trim() || "Co-DM", ...(raw.patches === true ? { patches: true } : {}) }
      : null;
  }
  if (raw.t === "codm-resync") return { t: "codm-resync", v: raw.v };
  if (raw.t === "codm") {
    const command = parseCommand(raw.command);
    return id(raw.commandId) && command ? { t: "codm", v: raw.v, commandId: raw.commandId, command } : null;
  }
  return null;
}

const listOrMissing = (x: unknown) => x === undefined || Array.isArray(x);
/** Whether a whole co-DM view, sent or made by applying changes, has the shape the co-DM's page reads. */
export function isCoDmView(v: unknown): v is CoDmView {
  if (!isRecord(v) || !str(v.campaign, 200) || !str(v.dmName, 80) || !str(v.you, 80) || !Array.isArray(v.connected) || !v.connected.every((x) => typeof x === "string")) return false;
  const g = v.game;
  if (!isRecord(g) || !isRecord(g.members) || !Array.isArray(g.rolls)) return false;
  if (!(g.combat === undefined || g.combat === null || isRecord(g.combat))) return false;
  return [g.handouts, g.world, g.encounters, g.maps, g.sessions, g.scenes, g.adventures, g.art].every(listOrMissing);
}

/** Returns the message if it is a well-formed message from the host to a co-DM, otherwise null. */
export function parseCoDmHostMessage(raw: unknown): CoDmHostMessage | null {
  if (!isRecord(raw) || typeof raw.v !== "number") return null;
  switch (raw.t) {
    case "codm-welcome":
      return str(raw.campaign, 200) && str(raw.dmName, 80) ? (raw as CoDmHostMessage) : null;
    case "codm-state":
      if (raw.seq !== undefined && !int(raw.seq, 0, Number.MAX_SAFE_INTEGER)) return null;
      return isCoDmView(raw.view) && messageSize(raw) <= MAX_CO_DM_VIEW_BYTES ? (raw as CoDmHostMessage) : null;
    case "codm-patch": {
      // As strict as the whole view: the change must be well formed and in size, and what it makes passes isCoDmView.
      if (!int(raw.seq, 1, Number.MAX_SAFE_INTEGER) || messageSize(raw) > MAX_CO_DM_VIEW_BYTES) return null;
      const change = parseChange(raw.change);
      return change ? { t: "codm-patch", v: raw.v, seq: raw.seq, change } : null;
    }
    case "denied":
      return str(raw.reason, 300) ? (raw as CoDmHostMessage) : null;
    case "ack":
      return id(raw.commandId) ? (raw as CoDmHostMessage) : null;
    case "image":
      return str(raw.id, 64) && typeof raw.data === "string" && raw.data.length <= 4_000_000 && /^data:image\/(jpeg|webp|png);base64,/.test(raw.data) ? (raw as CoDmHostMessage) : null;
    case "tile":
      return str(raw.mapId, 64) && Number.isInteger(raw.tx) && Number.isInteger(raw.ty) && typeof raw.version === "string" && typeof raw.data === "string" && /^data:image\/(jpeg|webp|png);base64,/.test(raw.data)
        ? (raw as CoDmHostMessage)
        : null;
    default:
      return null;
  }
}

// ---------- the host applying a co-DM's messages ----------

type WithoutVersion<T> = T extends unknown ? Omit<T, "v"> : never;
const send = <T extends { v: number }>(m: WithoutVersion<T>): T => ({ ...m, v: PROTOCOL_VERSION }) as unknown as T;
const now = () => new Date().toISOString();
function touch(c: HostCampaign): HostCampaign {
  return { ...c, updatedAt: now() };
}
/** Co-DMs' command ids are kept apart from players', so the two can never collide. */
const seenKey = (from: string) => `codm:${from}`;

function withoutCoDms(c: HostCampaign): HostCampaign {
  const seen = Object.fromEntries(Object.entries(c.seen).filter(([k]) => !k.startsWith("codm:")));
  return { ...c, coDms: {}, seen };
}

/**
 * Applies one message arriving on the co-DM link. `from` is the sender's verified device identity from the link.
 * Only a device that said hello with the current co-DM key is a co-DM; everyone else gets nothing.
 * `connected` lists the players connected now, so effects reach only someone who can take them.
 */
export function handleCoDmMessage(
  campaign: HostCampaign,
  from: string,
  raw: unknown,
  ctx: { content: Content; newId: () => string; connected: ReadonlySet<string> },
): HostResult {
  const nothing: HostResult = { campaign, replies: [], changed: false };
  const m = parseCoDmMessage(raw);
  if (!m) return nothing;
  const reply = (msg: HostMessage | CoDmHostMessage) => ({ to: from, msg: msg as HostMessage });
  if (m.v > PROTOCOL_VERSION) return { ...nothing, replies: [reply(send({ t: "denied", reason: "Your app is newer than the DM's. Ask the DM to update Mimic Box." }))] };
  const invite = campaign.coDmInvite;

  if (m.t === "codm-hello") {
    if (!invite || m.invite !== invite.key) {
      return { ...nothing, replies: [reply(send({ t: "denied", reason: "That co-DM link has ended or been replaced. Ask the DM for a new one." }))] };
    }
    // A reload gives the same person a new device identity: their older entry goes.
    const others = Object.values(campaign.coDms ?? {}).filter((x) => x.userId !== from && x.name.toLowerCase() !== m.name.toLowerCase());
    const me: CoDm = { userId: from, name: m.name, joinedAt: campaign.coDms?.[from]?.joinedAt ?? now() };
    const coDms = Object.fromEntries([...others, me].map((x) => [x.userId, x]));
    return {
      campaign: touch({ ...campaign, coDms }),
      replies: [reply(send<CoDmHostMessage & { v: number }>({ t: "codm-welcome", campaign: campaign.name, dmName: campaign.dmName || DEFAULT_DM_NAME }))],
      changed: true,
    };
  }

  // Asking for the whole view changes nothing in the campaign: the host's link sends it (coDmUpdate).
  if (m.t === "codm-resync") return nothing;
  const me = invite ? campaign.coDms?.[from] : undefined;
  if (!me) return nothing;
  const ack = reply(send({ t: "ack", commandId: m.commandId }));
  if (campaign.seen[seenKey(from)]?.includes(m.commandId)) return { ...nothing, replies: [ack] };
  const remembered = (c: HostCampaign): HostCampaign => ({ ...c, seen: { ...c.seen, [seenKey(from)]: [...(c.seen[seenKey(from)] ?? []), m.commandId].slice(-SEEN_COMMANDS_LIMIT) } });

  const done = applyCoDmCommand(campaign, m.command, me, ctx);
  if (!done) return { campaign: remembered(campaign), replies: [ack], changed: false };
  const effects = done.effect ? [{ to: done.effect.to, msg: send<HostMessage>({ t: "effect", effectId: ctx.newId(), effect: done.effect.effect }) }] : [];
  return { campaign: touch(remembered(done.campaign)), replies: [ack, ...effects], changed: true };
}

/** One co-DM command, applied to the campaign. Null when it is refused or changes nothing. */
function applyCoDmCommand(
  c: HostCampaign,
  cmd: CoDmCommand,
  me: CoDm,
  ctx: { newId: () => string; connected: ReadonlySet<string> },
): { campaign: HostCampaign; effect?: { to: string; effect: Effect } } | null {
  const ok = (campaign: HostCampaign) => (campaign === c ? null : { campaign });
  const combatant = (cid: string): Combatant | undefined => c.combat?.combatants.find((x) => x.id === cid);
  const inPlay = (mapId: string): MapScene | null => {
    const m = activeMap(c);
    return m && m.id === mapId ? m : null;
  };
  switch (cmd.c) {
    case "start-combat":
      return c.combat ? null : ok(startCombat(c, ctx.newId));
    case "end-combat":
      return c.combat ? ok(endCombat(c)) : null;
    case "next-turn":
      return ok(nextTurn(c));
    case "previous-turn":
      return ok(previousTurn(c));
    case "combatant": {
      const who = combatant(cmd.id);
      if (!who) return null;
      // Player characters' hit points live on their sheets, and they are never hidden.
      if (who.memberId && (cmd.hidden !== undefined || cmd.hp !== undefined)) return null;
      const patch: Partial<Combatant> = {};
      if (cmd.initiative !== undefined) patch.initiative = cmd.initiative;
      if (cmd.hidden !== undefined) patch.hidden = cmd.hidden;
      if (cmd.hp !== undefined) patch.hp = cmd.hp;
      return ok(updateCombatant(c, cmd.id, patch));
    }
    case "add-combatants":
      return c.combat ? ok(addToFight(c, cmd.list.map((f) => ({ ...f, id: ctx.newId() })), cmd.place, ctx.newId)) : null;
    case "remove-combatant":
      return combatant(cmd.id) && !combatant(cmd.id)!.memberId ? ok(removeCombatant(c, cmd.id)) : null;
    case "condition": {
      // Creatures only: a player character's conditions are on their sheet, and go there as an effect.
      const who = combatant(cmd.id);
      if (!who || who.memberId) return null;
      return ok(cmd.on ? setCreatureCondition(c, cmd.id, cmd.condition, cmd.rounds) : removeCreatureCondition(c, cmd.id, cmd.condition));
    }
    case "handout": {
      const h = (c.handouts ?? []).find((x) => x.id === cmd.id);
      return h && h.revealed !== cmd.revealed ? ok(setHandoutRevealed(c, cmd.id, cmd.revealed)) : null;
    }
    case "roll": {
      const roll: SharedRoll = { ...cmd.roll, id: ctx.newId(), by: me.name, characterName: "Co-DM", at: now() };
      return { campaign: { ...c, rolls: [...c.rolls, roll].slice(-ROLL_LOG_LIMIT) } };
    }
    case "move": {
      const m = inPlay(cmd.mapId);
      const token = m?.tokens.find((t) => t.id === cmd.tokenId);
      if (!m || !token) return null;
      const fits = (n: number) => (isGridless(m) ? Math.round(n * 100) === n * 100 : Number.isInteger(n));
      if (!fits(cmd.x) || !fits(cmd.y) || cmd.x < 0 || cmd.y < 0 || cmd.x > columns(m) - 1 || cmd.y > rows(m) - 1) return null;
      return ok(explore(saveToken(c, m.id, { ...token, x: cmd.x, y: cmd.y }), m.id));
    }
    case "reveal": {
      const m = inPlay(cmd.mapId);
      return m ? ok(setRevealed(c, m.id, cmd.cells, cmd.revealed)) : null;
    }
    case "door": {
      // Doors the DM placed open and close; drawing new ones is prep.
      const m = inPlay(cmd.mapId);
      if (!m || cmd.x >= columns(m) || cmd.y >= rows(m)) return null;
      const i = cmd.y * columns(m) + cmd.x;
      if (!(m.doors ?? []).some((d) => d.index === i)) return null;
      const next = { ...m, doors: (m.doors ?? []).map((d) => (d.index === i ? { ...d, open: !d.open } : d)) };
      return ok(explore({ ...c, maps: (c.maps ?? []).map((x) => (x.id === m.id ? next : x)) }, m.id));
    }
    case "template":
      // On the map in play only: a command from a co-DM still looking at the last map is refused.
      return inPlay(cmd.mapId) ? ok(placeTemplate(c, { kind: "codm", id: me.userId }, cmd.template, ctx.newId, { dmOnly: cmd.dmOnly }) ?? c) : null;
    case "template-remove":
      return inPlay(cmd.mapId) ? ok(removeTemplate(c, { kind: "codm", id: me.userId }, cmd.id) ?? c) : null;
    case "templates-clear":
      return inPlay(cmd.mapId) ? ok(clearTemplates(c)) : null;
    case "draw":
      return inPlay(cmd.mapId) ? ok(placeDrawing(c, { kind: "codm", id: me.userId }, cmd.drawing, ctx.newId, { dmOnly: cmd.dmOnly }) ?? c) : null;
    case "draw-remove":
      return inPlay(cmd.mapId) ? ok((cmd.id === null ? clearDrawings(c, { kind: "codm", id: me.userId }) : removeDrawing(c, { kind: "codm", id: me.userId }, cmd.id)) ?? c) : null;
    case "chat":
      return ok(sayInChat(c, { kind: "codm", id: me.userId }, cmd, ctx.newId) ?? c);
    case "ping":
      return inPlay(cmd.mapId) ? ok(ping(c, { kind: "codm", id: me.userId }, cmd, ctx.newId, { dmOnly: cmd.dmOnly }) ?? c) : null;
    case "effect":
      return c.members[cmd.userId] && ctx.connected.has(cmd.userId) ? { campaign: c, effect: { to: cmd.userId, effect: cmd.effect } } : null;
  }
}

/** Creature colour on the map. */
const CREATURE_COLOR = "#D9476B";

/**
 * Adds creatures to the fight in progress, and with `place` puts each one's token on the map in play: several at
 * once stand side by side from the middle of the map, five to a row. The DM's studio and co-DMs both use this.
 */
export function addToFight(c: HostCampaign, list: (NewFighter & { id: string })[], place: boolean, newId: () => string): HostCampaign {
  let next = c;
  list.forEach(({ figure, ...x }, i) => {
    const map = place ? activeMap(next) : null;
    if (map) {
      const cx = Math.min(columns(map) - 1, Math.floor(columns(map) / 2) + (i % 5));
      const cy = Math.min(rows(map) - 1, Math.floor(rows(map) / 2) + Math.floor(i / 5));
      const tokenId = newId();
      next = saveToken(next, map.id, { id: tokenId, name: x.name, x: cx, y: cy, memberId: null, hidden: x.hidden, color: CREATURE_COLOR, fight: true, ...(figure ? { figure } : {}) });
      next = addCombatant(next, { ...x, tokenId });
    } else next = addCombatant(next, x);
  });
  return next;
}
