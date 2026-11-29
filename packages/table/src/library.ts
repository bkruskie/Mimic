/**
 * The campaign library: copying prepared things from one campaign into another, so a map, a world page or a
 * whole adventure is made once and used again. Pure functions, like the rest of the host: the app reads and writes
 * the two campaigns, and copies the pictures and map tiles this plan names.
 *
 * What a copy is:
 * - Every copied thing gets a new id, and so do the things inside it (paragraphs, pins, lights, tokens, groups),
 *   so the two campaigns never share an id and deleting one copy never touches the other's pictures or tiles.
 * - Links between copied things follow the copies: an encounter's map, a scene's map, fight, handouts and world
 *   pages, an entry's parent, a scene's adventure. A link to something not copied is dropped (and reported);
 *   world [[links]] are by title, so they keep working wherever an entry of that title exists.
 * - Copies arrive hidden from players: no square revealed, no handout shown, no entry, paragraph or picture
 *   revealed, no scene done. Nothing becomes the map on the table or the scene being played.
 * - No live state comes along: the party's tokens belong to the other campaign's players and are left out, as
 *   are the tokens of a fight in progress. Tokens the DM placed (an NPC, a statue) come along. The target
 *   campaign's own fight, map and scene are untouched.
 */
import type { Handout, HostCampaign } from "./host.js";
import type { MapScene } from "./map.js";
import type { Encounter } from "./encounters.js";
import { inPlanOrder, type Adventure, type Scene } from "./scenes.js";
import type { WorldEntry } from "./world.js";

/** What the DM chose to copy, by id in the source campaign. */
export interface LibraryPick {
  maps: string[];
  /** Exactly the entries chosen: an entry inside another comes along only when chosen too (see entriesInside). */
  entries: string[];
  handouts: string[];
  encounters: string[];
  /** Adventures, each with all of its scenes. */
  adventures: string[];
  /** Scenes on their own, such as those in no adventure. */
  scenes: string[];
}

export const emptyPick = (): LibraryPick => ({ maps: [], entries: [], handouts: [], encounters: [], adventures: [], scenes: [] });

export interface LibraryCount {
  maps: number;
  entries: number;
  handouts: number;
  encounters: number;
  adventures: number;
  scenes: number;
}

export interface LibraryCopy {
  /** The target campaign with the copies added. */
  campaign: HostCampaign;
  /** Map tiles to copy: every tile of map `from` goes under map `to`. */
  tiles: { from: string; to: string }[];
  /** Pictures to copy: the picture kept as `from` is kept again as `to`. */
  images: { from: string; to: string }[];
  copied: LibraryCount;
  /** Links left out because what they point at wasn't copied, in plain words. */
  dropped: string[];
}

const uniq = (ids: readonly string[]) => [...new Set(ids)];

/** The entries inside an entry (a town's taverns and the people in them), however deep, without the entry itself. */
export function entriesInside(world: readonly WorldEntry[], id: string): string[] {
  const out = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of world) if (e.parentId && out.has(e.parentId) && !out.has(e.id)) out.add(e.id), (grew = true);
  }
  out.delete(id);
  return [...out];
}

/** The scenes a pick copies: every scene of a chosen adventure, and the scenes chosen on their own. */
function pickedScenes(c: HostCampaign, pick: LibraryPick): Scene[] {
  const ids = new Set(pick.scenes);
  return (c.scenes ?? []).filter((s) => ids.has(s.id) || (s.adventureId && pick.adventures.includes(s.adventureId)));
}

/**
 * The pick plus what its encounters and scenes use: an encounter's map, and a scene's map, fight (with its map),
 * handouts and world pages. The studio ticks these for the DM, who can untick any of them.
 */
export function withNeeds(c: HostCampaign, pick: LibraryPick): LibraryPick {
  const scenes = pickedScenes(c, pick);
  const encounters = uniq([...pick.encounters, ...scenes.flatMap((s) => (s.encounterId ? [s.encounterId] : []))]).filter((id) => (c.encounters ?? []).some((e) => e.id === id));
  const encounterMaps = (c.encounters ?? []).filter((e) => encounters.includes(e.id) && e.mapId).map((e) => e.mapId!);
  const has = <T extends { id: string }>(list: T[] | undefined) => (id: string) => (list ?? []).some((x) => x.id === id);
  return {
    ...pick,
    maps: uniq([...pick.maps, ...encounterMaps, ...scenes.flatMap((s) => (s.mapId ? [s.mapId] : []))]).filter(has(c.maps)),
    encounters,
    handouts: uniq([...pick.handouts, ...scenes.flatMap((s) => s.handoutIds)]).filter(has(c.handouts)),
    entries: uniq([...pick.entries, ...scenes.flatMap((s) => s.entryIds)]).filter(has(c.world)),
  };
}

/** How many things of each kind a pick copies, counting adventures' scenes. */
export function countPick(c: HostCampaign, pick: LibraryPick): LibraryCount {
  const has = <T extends { id: string }>(list: T[] | undefined, ids: string[]) => (list ?? []).filter((x) => ids.includes(x.id)).length;
  return {
    maps: has(c.maps, pick.maps),
    entries: has(c.world, pick.entries),
    handouts: has(c.handouts, pick.handouts),
    encounters: has(c.encounters, pick.encounters),
    adventures: has(c.adventures, pick.adventures),
    scenes: pickedScenes(c, pick).length,
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "1 map, 2 world entries and 1 adventure with 3 scenes", or "nothing". */
export function describeCount(n: LibraryCount): string {
  const parts = [
    n.maps && plural(n.maps, "map"),
    n.entries && plural(n.entries, "world entry", "world entries"),
    n.handouts && plural(n.handouts, "handout"),
    n.encounters && plural(n.encounters, "encounter"),
    n.adventures ? `${plural(n.adventures, "adventure")}${n.scenes ? ` with ${plural(n.scenes, "scene")}` : ""}` : n.scenes && plural(n.scenes, "scene"),
  ].filter((p): p is string => !!p);
  if (!parts.length) return "nothing";
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * Copies the picked things from `source` into `target`. See the top of this file for what a copy is. The source
 * is not changed; copying a campaign into itself is refused (the target comes back unchanged).
 */
export function copyToCampaign(source: HostCampaign, target: HostCampaign, pick: LibraryPick, newId: () => string): LibraryCopy {
  const none: LibraryCopy = { campaign: target, tiles: [], images: [], copied: { maps: 0, entries: 0, handouts: 0, encounters: 0, adventures: 0, scenes: 0 }, dropped: [] };
  if (source.id === target.id) return none;
  const now = new Date().toISOString();
  const tiles: LibraryCopy["tiles"] = [];
  const images: LibraryCopy["images"] = [];
  const dropped: string[] = [];
  const picture = (id: string) => {
    const to = newId();
    images.push({ from: id, to });
    return to;
  };

  // Maps: the prepared map, with nothing revealed, and without the party or a fight in progress.
  const fighting = new Set((source.combat?.combatants ?? []).flatMap((x) => (x.tokenId ? [x.tokenId] : [])));
  const mapIds = new Map<string, string>();
  const maps: MapScene[] = (source.maps ?? [])
    .filter((m) => pick.maps.includes(m.id))
    .map((m) => {
      const id = newId();
      mapIds.set(m.id, id);
      tiles.push({ from: m.id, to: id });
      return {
        ...m,
        id,
        revealed: [],
        tokens: m.tokens.filter((t) => !t.memberId && !fighting.has(t.id)).map((t) => ({ ...t, id: newId() })),
        ...(m.walls ? { walls: [...m.walls] } : {}),
        ...(m.doors ? { doors: m.doors.map((d) => ({ ...d })) } : {}),
        ...(m.explore ? { explore: { ...m.explore } } : {}),
        ...(m.pins ? { pins: m.pins.map((p) => ({ ...p, id: newId() })) } : {}),
        ...(m.lights ? { lights: m.lights.map((l) => ({ ...l, id: newId() })) } : {}),
      };
    });

  // World entries: hidden, every paragraph and picture hidden, parents kept when they come along too.
  const world = source.world ?? [];
  const entryPick = new Set(pick.entries);
  const entryIds = new Map<string, string>();
  for (const e of world) if (entryPick.has(e.id)) entryIds.set(e.id, newId());
  const entries: WorldEntry[] = world
    .filter((e) => entryPick.has(e.id))
    .map((e) => ({
      id: entryIds.get(e.id)!,
      kind: e.kind,
      title: e.title,
      parentId: e.parentId ? (entryIds.get(e.parentId) ?? null) : null,
      revealed: false,
      blocks: e.blocks.map((b) => ({ id: newId(), text: b.text, revealed: false })),
      questStatus: e.questStatus,
      image: e.image ? { id: picture(e.image.id), revealed: false } : null,
      updatedAt: now,
    }));

  // Handouts: hidden, with their pictures.
  const handoutIds = new Map<string, string>();
  const handouts: Handout[] = (source.handouts ?? [])
    .filter((h) => pick.handouts.includes(h.id))
    .map((h) => {
      const id = newId();
      handoutIds.set(h.id, id);
      return { id, title: h.title, body: h.body, revealed: false, revealedAt: null, createdAt: now, imageId: h.imageId ? picture(h.imageId) : null };
    });

  // Encounters: on the copy of their map, or on whatever map is up if their map stayed behind.
  const encounterIds = new Map<string, string>();
  const encounters: Encounter[] = (source.encounters ?? [])
    .filter((e) => pick.encounters.includes(e.id))
    .map((e) => {
      const id = newId();
      encounterIds.set(e.id, id);
      const mapId = e.mapId ? (mapIds.get(e.mapId) ?? null) : null;
      if (e.mapId && !mapId) dropped.push(`${e.name} runs on whatever map is up: its map wasn't copied.`);
      return { id, name: e.name, notes: e.notes, mapId, groups: e.groups.map((g) => ({ ...g, id: newId() })), updatedAt: now };
    });

  // Adventures and scenes: not yet played, linked to the copies.
  const adventureIds = new Map<string, string>();
  const adventures: Adventure[] = (source.adventures ?? [])
    .filter((a) => pick.adventures.includes(a.id))
    .map((a) => {
      const id = newId();
      adventureIds.set(a.id, id);
      return { id, title: a.title, summary: a.summary };
    });
  const scenes: Scene[] = pickedScenes(source, pick).map((s) => {
    const mapId = s.mapId ? (mapIds.get(s.mapId) ?? null) : null;
    const encounterId = s.encounterId ? (encounterIds.get(s.encounterId) ?? null) : null;
    const handoutLinks = s.handoutIds.flatMap((id) => (handoutIds.has(id) ? [handoutIds.get(id)!] : []));
    const entryLinks = s.entryIds.flatMap((id) => (entryIds.has(id) ? [entryIds.get(id)!] : []));
    const left = [
      s.mapId && !mapId && "its map",
      s.encounterId && !encounterId && "its fight",
      handoutLinks.length < s.handoutIds.length && plural(s.handoutIds.length - handoutLinks.length, "handout"),
      entryLinks.length < s.entryIds.length && plural(s.entryIds.length - entryLinks.length, "world page"),
    ].filter((x): x is string => !!x);
    if (left.length) {
      const one = left.length === 1 && !/^([2-9]|\d\d)/.test(left[0]!);
      dropped.push(`${s.title} leaves out ${left.join(" and ")}, which ${one ? "wasn't" : "weren't"} copied.`);
    }
    return {
      id: newId(),
      title: s.title,
      notes: s.notes,
      mapId,
      encounterId,
      handoutIds: handoutLinks,
      entryIds: entryLinks,
      done: false,
      ...(s.adventureId && adventureIds.has(s.adventureId) ? { adventureId: adventureIds.get(s.adventureId)! } : {}),
    };
  });

  const allAdventures = [...(target.adventures ?? []), ...adventures];
  const campaign: HostCampaign = {
    ...target,
    maps: [...(target.maps ?? []), ...maps],
    world: [...(target.world ?? []), ...entries],
    handouts: [...(target.handouts ?? []), ...handouts],
    encounters: [...(target.encounters ?? []), ...encounters],
    ...(allAdventures.length || target.adventures ? { adventures: allAdventures } : {}),
    scenes: inPlanOrder([...(target.scenes ?? []), ...scenes], allAdventures),
    updatedAt: now,
  };
  return {
    campaign,
    tiles,
    images,
    copied: { maps: maps.length, entries: entries.length, handouts: handouts.length, encounters: encounters.length, adventures: adventures.length, scenes: scenes.length },
    dropped,
  };
}
