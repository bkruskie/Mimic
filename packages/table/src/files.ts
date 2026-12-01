/**
 * Campaign files: a DM's backup of a campaign, and the way to move it to another device. Everything in an
 * imported file is checked; characters go through the ruleset's own import checks.
 */
import { readClock } from "./clock.js";
import { readSafety } from "./safety.js";
import { parseMadePlan } from "./map.js";
import { MACROS_MAX, TABLES_MAX, parseMacro, parseRandomTable, type ChatMacro, type RandomTable } from "./chat.js";
import { CharacterImportError, importCharacter, readCreatures, type Character, type Content } from "@mimicbox/ruleset-dnd5e";
import { readCombat } from "./combat.js";
import { readEncounters } from "./encounters.js";
import { readSessions } from "./session.js";
import { readAdventures, readScenes } from "./scenes.js";
import { readArt } from "./art.js";
import { GRID_KINDS, type GridKind } from "./grid.js";
import { cleanPages, HANDOUT_MAX_LENGTH, isImageData, type Handout, type HostCampaign, type Member } from "./host.js";
import { LIGHT_MAX, PIN_LAYERS, PIN_TEXT_MAX, isFigure, type Light, type MapScene, type Pin, type Token } from "./map.js";
import { QUEST_STATUSES, WORLD_KINDS, WORLD_TEXT_MAX, type WorldEntry } from "./world.js";
import type { SharedRoll } from "./protocol.js";

export const CAMPAIGN_FORMAT = "mimicbox-campaign";
export const CAMPAIGN_FORMAT_VERSION = 1;

export interface CampaignFile {
  format: typeof CAMPAIGN_FORMAT;
  formatVersion: number;
  exportedAt: string;
  /** The campaign without its room and key: those are made fresh on import, so old invite links stay dead. */
  campaign: Omit<HostCampaign, "room" | "key" | "seen">;
  /** Map images, as tiles keyed by map id and then "tx:ty". */
  tiles?: Record<string, Record<string, string>>;
  /** Handout pictures, keyed by image id. */
  images?: Record<string, string>;
  /** A checksum of the campaign, tiles and pictures, so a damaged file is caught instead of half-imported. */
  checksum?: string;
}

/**
 * A 64-bit checksum (two 32-bit FNV-1a hashes with different seeds) of the file's contents. It catches damage,
 * such as a truncated download or a sync conflict; it is not a signature and doesn't stop deliberate edits.
 */
export function campaignChecksum(file: { campaign?: unknown; tiles?: unknown; images?: unknown }): string {
  return fnv1a64([file.campaign, file.tiles ?? null, file.images ?? null]);
}

/** The checksum behind campaign and library files, of any JSON value. */
export function fnv1a64(value: unknown): string {
  const text = JSON.stringify(value);
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    a = Math.imul(a ^ ch, 0x01000193);
    b = Math.imul(b ^ ch, 0x01000193);
  }
  return `fnv1a64:${(a >>> 0).toString(16).padStart(8, "0")}${(b >>> 0).toString(16).padStart(8, "0")}`;
}

export class CampaignImportError extends Error {}

export function exportCampaign(c: HostCampaign, tiles?: Record<string, Record<string, string>>, images?: Record<string, string>): CampaignFile {
  // Access to the game stays on this computer: a backup carries no invite keys and no co-DMs (ADR 0009). Area
  // templates are play state of the map in play, so they stay behind too; importing never reads them.
  const { room: _room, key: _key, seen: _seen, coDmInvite: _coDmInvite, coDms: _coDms, templates: _templates, drawings: _drawings, pings: _pings, chat: _chat, xcardAt: _xcardAt, ...rest } = c;
  const file: CampaignFile = {
    format: CAMPAIGN_FORMAT,
    formatVersion: CAMPAIGN_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    campaign: rest,
    ...(tiles ? { tiles } : {}),
    ...(images && Object.keys(images).length ? { images } : {}),
  };
  return { ...file, checksum: campaignChecksum(file) };
}

const num = (x: unknown, min: number, max: number): x is number => typeof x === "number" && Number.isFinite(x) && x >= min && x <= max;

function readMap(m: unknown): MapScene | null {
  if (!isRecord(m) || typeof m.id !== "string" || typeof m.name !== "string" || !num(m.width, 1, 8192) || !num(m.height, 1, 8192)) return null;
  const g = m.grid;
  if (!isRecord(g) || !num(g.size, 16, 400) || !num(g.offsetX, 0, 800) || !num(g.offsetY, 0, 800)) return null;
  const kind = GRID_KINDS.includes(g.kind as GridKind) ? (g.kind as GridKind) : "square";
  const tokens: Token[] = (Array.isArray(m.tokens) ? m.tokens : []).filter(
    (t): t is Token => isRecord(t) && typeof t.id === "string" && typeof t.name === "string" && num(t.x, 0, 1000) && num(t.y, 0, 1000) && typeof t.color === "string",
  );
  return {
    id: m.id,
    name: m.name.slice(0, 60),
    width: m.width,
    height: m.height,
    grid: { size: g.size, offsetX: g.offsetX, offsetY: g.offsetY, kind },
    revealed: (Array.isArray(m.revealed) ? m.revealed : []).filter((i): i is number => Number.isInteger(i) && (i as number) >= 0),
    tokens: tokens.map((t) => ({ id: t.id, name: t.name.slice(0, 40), x: t.x, y: t.y, memberId: typeof t.memberId === "string" ? t.memberId : null, hidden: t.hidden === true, color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : "#C9973F", ...(num(t.light, 1, LIGHT_MAX) ? { light: Math.round(t.light) } : {}), ...(num(t.darkvision, 1, LIGHT_MAX) ? { darkvision: Math.round(t.darkvision) } : {}), ...(t.fight === true && typeof t.memberId !== "string" ? { fight: true as const } : {}), ...(isFigure(t.figure) ? { figure: t.figure } : {}), ...(typeof t.controller === "string" && t.controller.length <= 200 && typeof t.memberId !== "string" ? { controller: t.controller } : {}) })),
    walls: (Array.isArray(m.walls) ? m.walls : []).filter((i): i is number => Number.isInteger(i) && (i as number) >= 0),
    doors: (Array.isArray(m.doors) ? m.doors : [])
      .filter((d): d is { index: number; open: boolean; locked?: unknown } => isRecord(d) && Number.isInteger(d.index) && typeof d.open === "boolean")
      .map((d) => (d.locked === true && !d.open ? { index: d.index, open: false, locked: true as const } : { index: d.index, open: d.open })),
    explore: isRecord(m.explore) && typeof m.explore.on === "boolean" && num(m.explore.radius, 0, 60) ? { on: m.explore.on, radius: m.explore.radius } : { on: false, radius: 0 },
    pins: (Array.isArray(m.pins) ? m.pins : [])
      .filter((p): p is Pin => isRecord(p) && typeof p.id === "string" && typeof p.label === "string" && p.label.trim() !== "" && Number.isInteger(p.x) && Number.isInteger(p.y) && (PIN_LAYERS as readonly unknown[]).includes(p.layer))
      .map((p) => ({ id: p.id, x: p.x, y: p.y, label: p.label.slice(0, PIN_TEXT_MAX), layer: p.layer })),
    ...(m.dark === true ? { dark: true } : {}),
    ...readLights(m.lights),
    ...(parseMadePlan(m.made) ? { made: parseMadePlan(m.made)! } : {}),
  };
}

function readLights(raw: unknown): { lights?: Light[] } {
  const lights = (Array.isArray(raw) ? raw : [])
    .filter((l): l is Light => isRecord(l) && typeof l.id === "string" && Number.isInteger(l.x) && Number.isInteger(l.y) && (l.x as number) >= 0 && (l.y as number) >= 0 && num(l.radius, 1, LIGHT_MAX))
    .map((l) => ({ id: l.id, x: l.x, y: l.y, radius: Math.round(l.radius) }));
  return lights.length ? { lights } : {};
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * Reads a campaign file. The result gets a new room and key (from `fresh`), so the DM sends players a new invite
 * link. Characters that can't be read are dropped from the party and listed in `problems`.
 */
export function importCampaign(
  raw: unknown,
  content: Content,
  fresh: { room: string; key: string },
): { campaign: HostCampaign; problems: string[]; tiles: Record<string, Record<string, string>>; images: Record<string, string> } {
  if (!isRecord(raw) || raw.format !== CAMPAIGN_FORMAT) throw new CampaignImportError("That file isn't a Mimic Box campaign.");
  if (typeof raw.formatVersion !== "number" || raw.formatVersion < 1) throw new CampaignImportError("The campaign file has no valid version.");
  if (raw.formatVersion > CAMPAIGN_FORMAT_VERSION) throw new CampaignImportError("This campaign was saved by a newer version of Mimic Box. Update the app to open it.");
  // Files saved before checksums were added have none, and are still accepted.
  if (raw.checksum !== undefined && raw.checksum !== campaignChecksum(raw)) {
    throw new CampaignImportError("This campaign file was damaged or changed after it was saved, so it wasn't imported. Try another copy of the backup.");
  }
  const c = raw.campaign;
  if (!isRecord(c) || typeof c.id !== "string" || typeof c.name !== "string" || !isRecord(c.members) || !Array.isArray(c.rolls)) {
    throw new CampaignImportError("The campaign file is incomplete, so it wasn't imported.");
  }
  const problems: string[] = [];
  const members: Record<string, Member> = {};
  for (const [userId, m] of Object.entries(c.members)) {
    if (!isRecord(m) || typeof m.playerName !== "string") continue;
    let character: Character | null = null;
    if (m.character) {
      try {
        character = importCharacter(m.character, content);
      } catch (e) {
        problems.push(`${m.playerName}'s character couldn't be read (${e instanceof CharacterImportError ? e.message : "unknown error"}). They can share it again when they join.`);
      }
    }
    members[userId] = { userId, playerName: m.playerName.slice(0, 60), character, joinedAt: typeof m.joinedAt === "string" ? m.joinedAt : new Date().toISOString() };
  }
  const rolls = c.rolls.filter(
    (r): r is SharedRoll => isRecord(r) && typeof r.id === "string" && typeof r.label === "string" && typeof r.total === "number" && (r.visibility === "public" || r.visibility === "dm"),
  );
  const { handouts, images, maps, tiles, world, encounters, art, adventures, scenes, creatures } = readPrepared(c, raw);
  const now = new Date().toISOString();
  return {
    tiles,
    images,
    campaign: {
      id: c.id,
      name: c.name.slice(0, 80),
      room: fresh.room,
      key: fresh.key,
      members,
      rolls,
      handouts,
      maps,
      world,
      encounters,
      sessions: readSessions(c.sessions, handouts.map((h) => h.id)),
      scenes,
      adventures,
      art,
      shownArtId: art.some((a) => a.id === c.shownArtId) ? (c.shownArtId as string) : null,
      currentSceneId: scenes.some((s) => s.id === c.currentSceneId) ? (c.currentSceneId as string) : null,
      activeMapId: maps.some((m) => m.id === c.activeMapId) ? (c.activeMapId as string) : null,
      combat: readCombat(c.combat, { members: Object.keys(members), tokens: maps.flatMap((m) => m.tokens.map((t) => t.id)) }),
      ...(creatures.length ? { creatures } : {}),
      ...(Array.isArray(c.macros) && c.macros.length ? { macros: c.macros.map(parseMacro).filter((m): m is ChatMacro => m !== null).slice(0, MACROS_MAX) } : {}),
      ...(Array.isArray(c.randomTables) && c.randomTables.length ? { randomTables: c.randomTables.map(parseRandomTable).filter((t): t is RandomTable => t !== null).slice(0, TABLES_MAX) } : {}),
      ...(readSafety(c.safety) ? { safety: readSafety(c.safety)! } : {}),
      ...(readClock(c.clock) ? { clock: readClock(c.clock)! } : {}),
      seen: {},
      createdAt: typeof c.createdAt === "string" ? c.createdAt : now,
      updatedAt: now,
    },
    problems,
  };
}

/**
 * The prepared things in a campaign or library file, each checked: handouts, maps with their tiles, world entries,
 * encounters, pictures for the table, adventures and scenes, and the DM's own creatures. Pictures come along only
 * if something uses them and they are real images; links to things that didn't survive are dropped.
 */
export function readPrepared(c: Record<string, unknown>, raw: Record<string, unknown>) {
  const handouts: Handout[] = (Array.isArray(c.handouts) ? c.handouts : [])
    .filter((h): h is Record<string, unknown> => isRecord(h) && typeof h.id === "string" && typeof h.title === "string" && typeof h.body === "string")
    .map((h) => ({
      id: h.id as string,
      title: (h.title as string).slice(0, 120),
      body: (h.body as string).slice(0, HANDOUT_MAX_LENGTH),
      revealed: h.revealed === true && typeof h.revealedAt === "string",
      revealedAt: h.revealed === true && typeof h.revealedAt === "string" ? h.revealedAt : null,
      createdAt: typeof h.createdAt === "string" ? h.createdAt : new Date().toISOString(),
      imageId: typeof h.imageId === "string" && h.imageId.length <= 64 ? h.imageId : null,
      pages: cleanPages(h.pages),
    }));
  // Pictures come along only if a handout or world entry uses them and they are real images; an entry whose
  // picture is missing keeps its text.
  const images: Record<string, string> = {};
  const fileImages = isRecord(raw.images) ? raw.images : {};
  const keepImage = (id: string) => {
    const data = fileImages[id];
    if (!isImageData(data)) return false;
    images[id] = data;
    return true;
  };
  for (const h of handouts) {
    if (h.imageId && !keepImage(h.imageId)) h.imageId = null;
    // A PDF's pages: those whose pictures are in the file, in order. A handout with none keeps no page list.
    const pages = h.pages!.filter(keepImage);
    if (pages.length) h.pages = pages;
    else delete h.pages;
  }
  const maps = (Array.isArray(c.maps) ? c.maps : []).map(readMap).filter((m): m is MapScene => m !== null);
  const tiles: Record<string, Record<string, string>> = {};
  if (isRecord(raw.tiles)) {
    for (const m of maps) {
      const t = raw.tiles[m.id];
      if (!isRecord(t)) continue;
      tiles[m.id] = Object.fromEntries(Object.entries(t).filter(([k, v]) => /^\d+:\d+$/.test(k) && typeof v === "string" && /^data:image\/(jpeg|webp|png);base64,/.test(v))) as Record<string, string>;
    }
  }
  const world: WorldEntry[] = (Array.isArray(c.world) ? c.world : [])
    .filter((e): e is Record<string, unknown> => isRecord(e) && typeof e.id === "string" && typeof e.title === "string" && (WORLD_KINDS as readonly unknown[]).includes(e.kind))
    .map((e) => ({
      id: e.id as string,
      kind: e.kind as WorldEntry["kind"],
      title: (e.title as string).slice(0, 120),
      parentId: typeof e.parentId === "string" ? e.parentId : null,
      revealed: e.revealed === true,
      blocks: (Array.isArray(e.blocks) ? e.blocks : [])
        .filter((b): b is Record<string, unknown> => isRecord(b) && typeof b.id === "string" && typeof b.text === "string")
        .map((b) => ({ id: b.id as string, text: (b.text as string).slice(0, WORLD_TEXT_MAX), revealed: b.revealed === true })),
      questStatus: e.kind === "quest" && (QUEST_STATUSES as readonly unknown[]).includes(e.questStatus) ? (e.questStatus as WorldEntry["questStatus"]) : e.kind === "quest" ? "active" : null,
      image: isRecord(e.image) && typeof e.image.id === "string" && e.image.id.length <= 64 && keepImage(e.image.id) ? { id: e.image.id, revealed: e.image.revealed === true } : null,
      updatedAt: typeof e.updatedAt === "string" ? e.updatedAt : new Date().toISOString(),
    }));
  const ids = new Set(world.map((e) => e.id));
  for (const e of world) if (e.parentId && !ids.has(e.parentId)) e.parentId = null;
  const encounters = readEncounters(c.encounters, maps.map((m) => m.id));
  const art = readArt(c.art, keepImage);
  const adventures = readAdventures(c.adventures);
  const scenes = readScenes(c.scenes, { maps: maps.map((m) => m.id), encounters: encounters.map((e) => e.id), handouts: handouts.map((h) => h.id), entries: world.map((e) => e.id) }, adventures);
  const creatures = readCreatures(c.creatures);
  return { handouts, images, maps, tiles, world, encounters, art, adventures, scenes, creatures };
}
