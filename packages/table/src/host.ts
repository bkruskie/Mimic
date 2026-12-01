/**
 * The DM's host: the one authority for a game. These are pure functions over the host's state, so the rules that
 * keep secrets and stop repeated actions can be tested without a network. The app wires them to a live link.
 */
import type { Session } from "./session.js";
import type { Adventure, Scene } from "./scenes.js";
import { shownArt, type ArtPiece } from "./art.js";
import { CharacterImportError, derive, importCharacter, type Character, type Content, type HomebrewCreature } from "@mimicbox/ruleset-dnd5e";
import { actingTokenId, publicCombat, setMemberInitiative, type Combat } from "./combat.js";
import { activeMap, movePlayerToken, publicMap, togglePlayerDoor, lockedDoorTried, type MapScene } from "./map.js";
import type { Encounter } from "./encounters.js";
import type { CoDm, CoDmInvite } from "./codm.js";
import { publicWorld, type WorldEntry } from "./world.js";
import { placeTemplate, publicTemplates, removeTemplate, type AreaTemplate } from "./templates.js";
import { safetyOf, tapXCard, type Safety } from "./safety.js";
import { clockOf, describeClock, type GameClock } from "./clock.js";
import { publicChat, sayInChat, type ChatLine, type ChatMacro, type RandomTable } from "./chat.js";
import { clearDrawings, ping, placeDrawing, publicDrawings, publicPings, removeDrawing, type MapDrawing, type MapPing } from "./drawings.js";
import {
  PROTOCOL_VERSION,
  parsePlayerMessage,
  type CharacterSummary,
  type DisplayView,
  type HostMessage,
  type PartyMember,
  type PublicHandout,
  type SharedRoll,
} from "./protocol.js";

/** Rolls the host keeps; older ones drop off. */
export const ROLL_LOG_LIMIT = 100;
/** Command ids remembered per member to recognise a resent command after a reconnect. */
export const SEEN_COMMANDS_LIMIT = 500;

export interface Member {
  userId: string;
  playerName: string;
  /** The working copy of the character the player brought, as they last shared it. */
  character: Character | null;
  joinedAt: string;
}

/** A handout or note the DM writes. Hidden until revealed; hiding it again removes it from players' views. */
export interface Handout {
  id: string;
  title: string;
  body: string;
  revealed: boolean;
  revealedAt: string | null;
  createdAt: string;
  /** A picture kept on the DM's device by this id, sent to players only once the handout is shown. */
  imageId?: string | null;
  /**
   * The pages of a PDF the DM attached, in order: pictures rendered on the DM's computer and kept by id like
   * `imageId`. Players get the pictures once the handout is shown, never the PDF. Missing when there is no PDF.
   */
  pages?: string[];
}

/** Longest handout text accepted, in characters. */
export const HANDOUT_MAX_LENGTH = 20000;
/** Handout pictures are scaled so their longest edge is at most this many pixels. */
export const HANDOUT_IMAGE_EDGE = 1600;
/** Most pages a handout's PDF may have: each page becomes a picture players receive. */
export const HANDOUT_PAGES_MAX = 20;
/** Largest PDF the studio reads, in bytes (20 MB). */
export const HANDOUT_PDF_MAX_BYTES = 20 * 1024 * 1024;
/** Largest handout picture accepted, as a data URL, in characters (about 3 MB of image). */
export const IMAGE_MAX_CHARS = 4_000_000;
/** A handout picture as a data URL: JPEG, PNG or WebP, within the size limit. */
export const isImageData = (v: unknown): v is string =>
  typeof v === "string" && v.length <= IMAGE_MAX_CHARS && /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(v);

/** A campaign as the DM's device stores it. */
export interface HostCampaign {
  id: string;
  name: string;
  /** Signalling room name and room key; replacing them invalidates every earlier invite link. */
  room: string;
  key: string;
  members: Record<string, Member>;
  rolls: SharedRoll[];
  /** Missing on campaigns saved before handouts. */
  handouts?: Handout[];
  /** The fight in progress, if any. */
  combat?: Combat | null;
  /** Places, people, factions, quests and lore. */
  world?: WorldEntry[];
  /** Fights the DM prepared ahead. DM-only: never sent to players. */
  encounters?: Encounter[];
  /** Battle maps, and the one players see. */
  maps?: MapScene[];
  activeMapId?: string | null;
  /**
   * Area templates on the map in play, everyone's: play state, cleared when the map stops being shown and never in
   * backups. Those marked dmOnly reach the DM and co-DMs only.
   */
  templates?: AreaTemplate[];
  /** Lines and notes on the map in play, and its latest pings (drawings.ts): play state like templates. */
  drawings?: MapDrawing[];
  pings?: MapPing[];
  /** The table chat, its latest lines (chat.ts). Whispers included: the DM's side reads every line. */
  chat?: ChatLine[];
  /** The DM's macros for the chat: prepared, so kept in backups. DM-only. */
  macros?: ChatMacro[];
  /** The DM's random tables and decks, rolled on from the chat. Prepared, so kept in backups. DM-only. */
  randomTables?: RandomTable[];
  /** Lines, veils and the X-card (safety.ts). Prepared, so kept in backups. */
  safety?: Safety;
  /** The time in the world (clock.ts). */
  clock?: GameClock;
  /** When a player last tapped the X-card: never who. Play state. */
  xcardAt?: string;
  /** Sessions played, with their logs and recaps. DM-only: players see a recap only when it is shared as a handout. */
  sessions?: Session[];
  /** The DM's plan, in order, and the scene being played. DM-only. */
  scenes?: Scene[];
  currentSceneId?: string | null;
  /** Adventures grouping the scenes, in order. DM-only. Missing on campaigns saved before adventures. */
  adventures?: Adventure[];
  /** Pictures for the table display, and the one up now. Never sent to players. */
  art?: ArtPiece[];
  shownArtId?: string | null;
  /** The co-DM invite, if the DM has made one (ADR 0009). Never sent to anyone, never in backups. */
  coDmInvite?: CoDmInvite | null;
  /** Co-DMs who joined with it, by device identity. */
  coDms?: Record<string, CoDm>;
  /** The DM's name as co-DMs see it. */
  dmName?: string;
  /**
   * The DM's own creatures this campaign uses, copied in from the library when an encounter or a fight takes one,
   * so their stat blocks work here (and in a backup) without the library. DM-only: never sent to players.
   */
  creatures?: HomebrewCreature[];
  /** Recently applied command ids, per member (co-DMs' under "codm:<id>"). */
  seen: Record<string, string[]>;
  createdAt: string;
  updatedAt: string;
}

export interface HostReply {
  to: string;
  msg: HostMessage;
}

export interface HostResult {
  campaign: HostCampaign;
  replies: HostReply[];
  /** True when the party or roll log changed, so every audience needs a fresh view. */
  changed: boolean;
}

const now = () => new Date().toISOString();
type WithoutVersion<T> = T extends unknown ? Omit<T, "v"> : never;
const msg = (m: WithoutVersion<HostMessage>): HostMessage => ({ ...m, v: PROTOCOL_VERSION }) as HostMessage;

export function createCampaign(input: { id: string; name: string; room: string; key: string }): HostCampaign {
  const t = now();
  return { ...input, members: {}, rolls: [], seen: {}, createdAt: t, updatedAt: t };
}

/**
 * Applies one message from a connected device. `from` is the sender's verified device identity from the link,
 * never anything inside the message. Unknown senders may only say hello with the right invite key.
 */
export function handlePlayerMessage(campaign: HostCampaign, from: string, raw: unknown, content: Content, newId: () => string): HostResult {
  const nothing: HostResult = { campaign, replies: [], changed: false };
  const m = parsePlayerMessage(raw);
  if (!m) return nothing;
  if (m.v > PROTOCOL_VERSION) {
    return { ...nothing, replies: [{ to: from, msg: msg({ t: "denied", reason: "Your app is newer than the DM's. Ask the DM to update Mimic Box." }) }] };
  }
  const member = campaign.members[from];

  if (m.t === "hello") {
    if (m.invite !== campaign.key) {
      return { ...nothing, replies: [{ to: from, msg: msg({ t: "denied", reason: "That invite link has been replaced. Ask the DM for the new one." }) }] };
    }
    const next: Member = member ? { ...member, playerName: m.playerName } : { userId: from, playerName: m.playerName, character: null, joinedAt: now() };
    return {
      campaign: touch({ ...campaign, members: { ...campaign.members, [from]: next } }),
      replies: [{ to: from, msg: msg({ t: "welcome", campaign: campaign.name, memberId: from, privateRolls: true }) }],
      changed: true,
    };
  }

  if (!member) return nothing;
  if (wasSeen(campaign, from, m.commandId)) {
    // A resend after a dropped connection: confirm it again, change nothing.
    return { ...nothing, replies: [{ to: from, msg: msg({ t: "ack", commandId: m.commandId }) }] };
  }

  if (m.t === "character") {
    let character: Character;
    try {
      character = importCharacter(m.character, content);
    } catch (e) {
      const reason = e instanceof CharacterImportError ? e.message : "The DM's app couldn't read that character.";
      return { ...nothing, replies: [{ to: from, msg: msg({ t: "denied", reason }) }] };
    }
    const next = { ...campaign, members: { ...campaign.members, [from]: { ...member, character } } };
    return { campaign: touch(remember(next, from, m.commandId)), replies: [{ to: from, msg: msg({ t: "ack", commandId: m.commandId }) }], changed: true };
  }

  if (m.t === "move") {
    const next = movePlayerToken(campaign, from, m.tokenId, m.x, m.y);
    const acked = { to: from, msg: msg({ t: "ack", commandId: m.commandId }) };
    // A refused move still sends everyone a fresh view, so the player's token snaps back.
    return { campaign: touch(remember(next ?? campaign, from, m.commandId)), replies: [acked], changed: true };
  }

  if (m.t === "door") {
    // A locked door stays shut, and the table chat tells the player, and the DM's side, that it's locked.
    if (lockedDoorTried(campaign, from, m.x, m.y)) {
      const name = campaign.members[from]?.character?.name?.trim() || campaign.members[from]?.playerName || "Someone";
      const told = sayInChat(campaign, { kind: "dm" }, { text: `${name} tries the door: it's locked.`, to: [from], desc: true }, newId) ?? campaign;
      return { campaign: touch(remember(told, from, m.commandId)), replies: [{ to: from, msg: msg({ t: "ack", commandId: m.commandId }) }], changed: true };
    }
    const next = togglePlayerDoor(campaign, from, m.x, m.y);
    return { campaign: touch(remember(next ?? campaign, from, m.commandId)), replies: [{ to: from, msg: msg({ t: "ack", commandId: m.commandId }) }], changed: Boolean(next) };
  }

  if (m.t === "template" || m.t === "template-remove") {
    const by = { kind: "member" as const, id: from };
    const next = m.t === "template" ? placeTemplate(campaign, by, m.template, newId) : removeTemplate(campaign, by, m.id);
    return { campaign: touch(remember(next ?? campaign, from, m.commandId)), replies: [{ to: from, msg: msg({ t: "ack", commandId: m.commandId }) }], changed: Boolean(next) };
  }

  if (m.t === "xcard") {
    const next = campaign.members[from] ? tapXCard(campaign) : null;
    return { campaign: touch(remember(next ?? campaign, from, m.commandId)), replies: [{ to: from, msg: msg({ t: "ack", commandId: m.commandId }) }], changed: Boolean(next) };
  }

  if (m.t === "chat") {
    const next = sayInChat(campaign, { kind: "member", id: from }, { text: m.text, to: m.to, emote: m.emote }, newId);
    return { campaign: touch(remember(next ?? campaign, from, m.commandId)), replies: [{ to: from, msg: msg({ t: "ack", commandId: m.commandId }) }], changed: Boolean(next) };
  }

  if (m.t === "draw" || m.t === "draw-remove" || m.t === "ping") {
    const by = { kind: "member" as const, id: from };
    const next = m.t === "draw" ? placeDrawing(campaign, by, m.drawing, newId) : m.t === "ping" ? ping(campaign, by, m, newId) : m.id === null ? clearDrawings(campaign, by) : removeDrawing(campaign, by, m.id);
    return { campaign: touch(remember(next ?? campaign, from, m.commandId)), replies: [{ to: from, msg: msg({ t: "ack", commandId: m.commandId }) }], changed: Boolean(next) };
  }

  if (m.t === "initiative") {
    const next = setMemberInitiative(campaign, from, m.total);
    const acked = { to: from, msg: msg({ t: "ack", commandId: m.commandId }) };
    if (!next) return { campaign: touch(remember(campaign, from, m.commandId)), replies: [acked], changed: false };
    return { campaign: touch(remember(next, from, m.commandId)), replies: [acked], changed: true };
  }

  // A shared roll: public at the table, or for the DM's eyes only (and co-DMs'), never anyone else's.
  const { visibility = "public", ...shared } = m.roll;
  const roll: SharedRoll = { ...shared, id: newId(), by: member.playerName, at: now(), visibility, ...(visibility === "dm" ? { sentPrivately: true as const } : {}) };
  const next = { ...campaign, rolls: [...campaign.rolls, roll].slice(-ROLL_LOG_LIMIT) };
  return { campaign: touch(remember(next, from, m.commandId)), replies: [{ to: from, msg: msg({ t: "ack", commandId: m.commandId }) }], changed: true };
}

/** The DM's own roll, public or seen by the DM only. */
export function addDmRoll(campaign: HostCampaign, roll: Omit<SharedRoll, "id" | "at">, newId: () => string): HostCampaign {
  return touch({ ...campaign, rolls: [...campaign.rolls, { ...roll, id: newId(), at: now() }].slice(-ROLL_LOG_LIMIT) });
}

/** A handout's pictures: its picture, then its PDF's pages in order. */
export function handoutImageIds(h: Pick<Handout, "imageId" | "pages">): string[] {
  return [...(h.imageId ? [h.imageId] : []), ...(h.pages ?? [])];
}

/** Page ids as kept: strings of at most 64 characters, each once, at most HANDOUT_PAGES_MAX. */
export function cleanPages(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((p): p is string => typeof p === "string" && p.length > 0 && p.length <= 64))].slice(0, HANDOUT_PAGES_MAX);
}

/** Adds or updates a handout. New handouts start hidden. Leaving `pages` out keeps the pages it has. */
export function saveHandout(campaign: HostCampaign, h: Pick<Handout, "id" | "title" | "body" | "imageId"> & { pages?: string[] }): HostCampaign {
  const list = campaign.handouts ?? [];
  const existing = list.find((x) => x.id === h.id);
  const pages = cleanPages(h.pages ?? existing?.pages);
  const content = { title: h.title.slice(0, 120), body: h.body.slice(0, HANDOUT_MAX_LENGTH), imageId: h.imageId ?? null };
  const next: Handout = existing ? { ...existing, ...content } : { id: h.id, ...content, revealed: false, revealedAt: null, createdAt: now() };
  if (pages.length) next.pages = pages;
  else delete next.pages;
  return touch({ ...campaign, handouts: existing ? list.map((x) => (x.id === h.id ? next : x)) : [...list, next] });
}

/** Shows a handout to the party and the table display, or hides it again. */
export function setHandoutRevealed(campaign: HostCampaign, id: string, revealed: boolean): HostCampaign {
  return touch({ ...campaign, handouts: (campaign.handouts ?? []).map((h) => (h.id === id ? { ...h, revealed, revealedAt: revealed ? now() : null } : h)) });
}

export function removeHandout(campaign: HostCampaign, id: string): HostCampaign {
  return touch({ ...campaign, handouts: (campaign.handouts ?? []).filter((h) => h.id !== id) });
}

/** Revealed handouts, newest reveal last. Hidden ones are never part of any view. */
export function revealedHandouts(campaign: HostCampaign): PublicHandout[] {
  return (campaign.handouts ?? [])
    .filter((h) => h.revealed && h.revealedAt)
    .sort((a, b) => a.revealedAt!.localeCompare(b.revealedAt!))
    .map((h) => ({ id: h.id, title: h.title, body: h.body, imageId: h.imageId ?? null, ...(h.pages?.length ? { pages: [...h.pages] } : {}), revealedAt: h.revealedAt! }));
}

/** Removes a player from the campaign. Their invite key still works until the DM replaces the link. */
export function removeMember(campaign: HostCampaign, userId: string): HostCampaign {
  const members = { ...campaign.members };
  delete members[userId];
  const seen = { ...campaign.seen };
  delete seen[userId];
  // Creatures they controlled go back to the DM.
  const maps = campaign.maps?.map((m) => (m.tokens.some((t) => t.controller === userId) ? { ...m, tokens: m.tokens.map(({ controller, ...t }) => (controller === userId ? t : { ...t, ...(controller ? { controller } : {}) })) } : m));
  // So do their templates.
  const templates = campaign.templates?.filter((t) => !(t.by.kind === "member" && t.by.id === userId));
  // And their drawings.
  const drawings = campaign.drawings?.filter((d) => !(d.by.kind === "member" && d.by.id === userId));
  return touch({ ...campaign, members, seen, ...(maps ? { maps } : {}), ...(templates ? { templates } : {}), ...(drawings ? { drawings } : {}) });
}

/** A new room and key: every earlier invite link stops working, and members need the new link. */
export function replaceInvite(campaign: HostCampaign, room: string, key: string): HostCampaign {
  return touch({ ...campaign, room, key });
}

// ---------- what each audience sees ----------

export function summarize(character: Character, content: Content): CharacterSummary {
  const s = derive(character, content);
  return {
    name: character.name,
    classSummary: s.classSummary,
    speciesName: s.speciesName,
    level: s.level,
    hp: { current: s.hp.current, max: s.hp.max.value, temp: s.hp.temp },
    ac: s.ac.value,
    passivePerception: s.passive.perception,
    conditions: [...character.state.conditions],
    exhaustion: character.state.exhaustion,
    portrait: character.portrait,
  };
}

function party(campaign: HostCampaign, connected: ReadonlySet<string>, content: Content): PartyMember[] {
  return Object.values(campaign.members)
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
    .map((m) => ({ userId: m.userId, playerName: m.playerName, connected: connected.has(m.userId), character: m.character ? summarize(m.character, content) : null }));
}

/** Players see the party's summaries and public rolls only: never DM-only rolls or other players' full sheets. */
export function playerView(campaign: HostCampaign, connected: ReadonlySet<string>, content: Content, viewer: string | null = null): HostMessage[] {
  const m = activeMap(campaign);
  const map = m ? publicMap(m, viewer, actingTokenId(campaign)) : null;
  return [
    msg({ t: "party", members: party(campaign, connected, content) }),
    msg({ t: "rolls", rolls: campaign.rolls.filter((r) => r.visibility === "public").slice(-30) }),
    msg({ t: "handouts", handouts: revealedHandouts(campaign) }),
    msg({ t: "combat", combat: publicCombat(campaign, tokenIds(map)) }),
    msg({ t: "map", map: map ? { ...map, templates: publicTemplates(campaign, viewer), drawings: publicDrawings(campaign, viewer), pings: publicPings(campaign) } : null }),
    msg({ t: "world", entries: publicWorld(campaign) }),
    ...(viewer ? [msg({ t: "chat", lines: publicChat(campaign, viewer) }), msg({ t: "safety", ...safetyOf(campaign) }), msg({ t: "clock", text: clockOf(campaign).shown ? describeClock(clockOf(campaign).minutes) : null })] : []),
  ];
}

/** A table display sees the same as a player, and nothing it could act on. */
export function displayView(campaign: HostCampaign, connected: ReadonlySet<string>, content: Content): DisplayView {
  const m = activeMap(campaign);
  const map = m ? publicMap(m, null, actingTokenId(campaign)) : null;
  return {
    t: "display",
    v: PROTOCOL_VERSION,
    campaign: campaign.name,
    members: party(campaign, connected, content),
    rolls: campaign.rolls.filter((r) => r.visibility === "public").slice(-12),
    spotlight: revealedHandouts(campaign).at(-1) ?? null,
    art: (() => {
      const a = shownArt(campaign);
      return a ? { imageId: a.imageId, caption: a.caption } : null;
    })(),
    combat: publicCombat(campaign, tokenIds(map)),
    map: map ? { ...map, templates: publicTemplates(campaign, null), drawings: publicDrawings(campaign, null), pings: publicPings(campaign) } : null,
  };
}

/** The tokens a viewer receives, so the turn order names only those (publicCombat). */
const tokenIds = (map: { tokens: readonly { id: string }[] } | null): Set<string> => new Set(map?.tokens.map((t) => t.id));

function touch(c: HostCampaign): HostCampaign {
  return { ...c, updatedAt: now() };
}

function wasSeen(c: HostCampaign, from: string, commandId: string): boolean {
  return c.seen[from]?.includes(commandId) ?? false;
}

function remember(c: HostCampaign, from: string, commandId: string): HostCampaign {
  return { ...c, seen: { ...c.seen, [from]: [...(c.seen[from] ?? []), commandId].slice(-SEEN_COMMANDS_LIMIT) } };
}

/**
 * Every picture players may have: those of shown handouts (with their PDFs' pages) and of shown world entries.
 * Nothing else is ever sent.
 */
export function sharedImageIds(campaign: HostCampaign): string[] {
  const ids = [...revealedHandouts(campaign).flatMap(handoutImageIds), ...publicWorld(campaign).map((e) => e.imageId)];
  return [...new Set(ids.filter((x): x is string => !!x))];
}

/** Every picture the campaign uses, for backups. */
export function campaignImageIds(campaign: HostCampaign): string[] {
  const ids = [...(campaign.handouts ?? []).flatMap(handoutImageIds), ...(campaign.world ?? []).map((e) => e.image?.id), ...(campaign.art ?? []).map((a) => a.imageId)];
  return [...new Set(ids.filter((x): x is string => !!x))];
}
