/**
 * The DM's library: reusable things kept on the DM's computer outside any campaign (maps with their tiles, world
 * entries with pictures, handouts, encounters, adventures with scenes, pictures for the table and sounds), and the
 * DM's own creatures. Any campaign can take a copy, and any campaign can save copies into it.
 *
 * Saving to and adding from the library are the campaign library's copies (library.ts), with the library standing
 * in as a campaign: new ids for everything except creatures, links rewired, nothing revealed, no party tokens and
 * no fight's creatures. So things arrive in campaigns hidden, exactly as copies between campaigns do. Pure
 * functions; the studio reads and writes the library and copies the pictures, tiles and sound files they name.
 *
 * The library moves to another computer, or to another DM, as a `.mimicbox-library` file. Importing one adds its
 * contents to the library already here (under new ids), so importing a friend's library never replaces your own.
 */
import { checkCreature, homebrewCreatureId, mergeCreatures, type HomebrewCreature } from "@mimicbox/ruleset-dnd5e";
import type { ArtPiece } from "./art.js";
import type { Encounter } from "./encounters.js";
import { fnv1a64, readPrepared } from "./files.js";
import { createCampaign, handoutImageIds, type Handout } from "./host.js";
import { copyToCampaign, emptyPick, type LibraryCampaign, type LibraryCopy, type LibraryCount, type LibraryPick, type LibrarySound } from "./library.js";
import type { MapScene } from "./map.js";
import type { Adventure, Scene } from "./scenes.js";
import type { WorldEntry } from "./world.js";

export interface Library<S extends LibrarySound = LibrarySound> {
  maps: MapScene[];
  world: WorldEntry[];
  handouts: Handout[];
  encounters: Encounter[];
  adventures: Adventure[];
  scenes: Scene[];
  art: ArtPiece[];
  /** Sound tracks; their audio stays on this computer, like a campaign's. */
  sounds: S[];
  creatures: HomebrewCreature[];
  updatedAt: string;
}

/** The id the library goes by when it stands in as a campaign; no campaign has it. */
export const LIBRARY_ID = "library";

export const emptyLibrary = <S extends LibrarySound = LibrarySound>(): Library<S> => ({ maps: [], world: [], handouts: [], encounters: [], adventures: [], scenes: [], art: [], sounds: [], creatures: [], updatedAt: new Date(0).toISOString() });

/** The library as a campaign with no players, no fight and nothing on the table, so the campaign copies work on it. */
export function libraryAsCampaign<S extends LibrarySound>(lib: Library<S>, id = LIBRARY_ID): LibraryCampaign & { sounds: S[] } {
  return {
    ...createCampaign({ id, name: "your library", room: "", key: "" }),
    maps: lib.maps,
    world: lib.world,
    handouts: lib.handouts,
    encounters: lib.encounters,
    adventures: lib.adventures,
    scenes: lib.scenes,
    art: lib.art,
    sounds: lib.sounds,
    creatures: lib.creatures,
    activeMapId: null,
    combat: null,
    currentSceneId: null,
    shownArtId: null,
    updatedAt: lib.updatedAt,
  };
}

function campaignAsLibrary<S extends LibrarySound>(c: LibraryCampaign): Library<S> {
  return {
    maps: c.maps ?? [],
    world: c.world ?? [],
    handouts: c.handouts ?? [],
    encounters: c.encounters ?? [],
    adventures: c.adventures ?? [],
    scenes: c.scenes ?? [],
    art: c.art ?? [],
    sounds: (c.sounds ?? []) as S[],
    creatures: c.creatures ?? [],
    updatedAt: c.updatedAt,
  };
}

export type LibrarySave<S extends LibrarySound = LibrarySound> = Omit<LibraryCopy, "campaign"> & { library: Library<S> };

/** Copies the picked things from a campaign into the library. The campaign is not changed. */
export function saveToLibrary<S extends LibrarySound>(lib: Library<S>, from: LibraryCampaign, pick: LibraryPick, newId: () => string): LibrarySave<S> {
  const r = copyToCampaign<LibraryCampaign>(from, libraryAsCampaign(lib), pick, newId);
  return { ...r, library: campaignAsLibrary<S>(r.campaign) };
}

/** Copies the picked things from the library into a campaign, hidden from players. The library is not changed. */
export function addFromLibrary<C extends LibraryCampaign>(lib: Library, to: C, pick: LibraryPick, newId: () => string): LibraryCopy<C> {
  return copyToCampaign<C>(libraryAsCampaign(lib) as unknown as C, to, pick, newId);
}

/** Everything in the library, as a pick. */
export function pickEverything(lib: Library): LibraryPick {
  const ids = <T extends { id: string }>(l: T[]) => l.map((x) => x.id);
  return { maps: ids(lib.maps), entries: ids(lib.world), handouts: ids(lib.handouts), encounters: ids(lib.encounters), adventures: ids(lib.adventures), scenes: ids(lib.scenes), art: ids(lib.art), sounds: ids(lib.sounds), creatures: ids(lib.creatures) };
}

/** Every picture the library's things use: handout pictures and PDF pages, world entry pictures and table art. */
export function libraryImageIds(lib: Pick<Library, "handouts" | "world" | "art">): string[] {
  return [...new Set([...lib.handouts.flatMap(handoutImageIds), ...lib.world.flatMap((e) => (e.image ? [e.image.id] : [])), ...lib.art.map((a) => a.imageId)])];
}

/**
 * Takes the picked things out of the library. Links to them are dropped (an encounter on a removed map runs on
 * whatever map is up; a scene forgets a removed handout), and so are the scenes of a removed adventure. Returns
 * what the studio should delete from storage: the maps' tiles, the pictures and the sound files nothing uses now.
 */
export function removeFromLibrary<S extends LibrarySound>(lib: Library<S>, pick: LibraryPick): { library: Library<S>; tiles: string[]; images: string[]; sounds: string[]; removed: LibraryCount } {
  const drop = (ids: string[]) => {
    const set = new Set(ids);
    return <T extends { id: string }>(x: T) => !set.has(x.id);
  };
  const keepMap = drop(pick.maps);
  const keepEntry = drop(pick.entries);
  const keepHandout = drop(pick.handouts);
  const keepEncounter = drop(pick.encounters);
  const keepAdventure = drop(pick.adventures);
  const sceneGone = new Set([...pick.scenes, ...lib.scenes.filter((s) => s.adventureId && pick.adventures.includes(s.adventureId)).map((s) => s.id)]);
  const maps = lib.maps.filter(keepMap);
  const world = lib.world.filter(keepEntry).map((e) => (e.parentId && !keepEntry({ id: e.parentId }) ? { ...e, parentId: null } : e));
  const handouts = lib.handouts.filter(keepHandout);
  const has = (list: { id: string }[]) => (id: string | null) => id !== null && list.some((x) => x.id === id);
  const encounters = lib.encounters.filter(keepEncounter).map((e) => (e.mapId && !has(maps)(e.mapId) ? { ...e, mapId: null } : e));
  const adventures = lib.adventures.filter(keepAdventure);
  const scenes = lib.scenes
    .filter((s) => !sceneGone.has(s.id))
    .map((s) => ({
      ...s,
      mapId: has(maps)(s.mapId) ? s.mapId : null,
      encounterId: has(encounters)(s.encounterId) ? s.encounterId : null,
      handoutIds: s.handoutIds.filter(has(handouts)),
      entryIds: s.entryIds.filter(has(world)),
    }));
  const art = lib.art.filter(drop(pick.art));
  const sounds = lib.sounds.filter(drop(pick.sounds));
  // A creature an encounter still fights with stays, so that encounter's stat blocks keep working.
  const used = new Set(encounters.flatMap((e) => e.groups.map((g) => homebrewCreatureId(g.monsterId))));
  const creatures = lib.creatures.filter((c) => !pick.creatures.includes(c.id) || used.has(c.id));
  const stillUsed = new Set(libraryImageIds({ handouts, world, art }));
  const goneImages = [...lib.handouts.filter((h) => !keepHandout(h)).flatMap(handoutImageIds), ...lib.world.filter((e) => !keepEntry(e)).flatMap((e) => (e.image ? [e.image.id] : [])), ...lib.art.filter((a) => !art.includes(a)).map((a) => a.imageId)].filter((id) => !stillUsed.has(id));
  const library = { maps, world, handouts, encounters, adventures, scenes, art, sounds, creatures, updatedAt: new Date().toISOString() };
  return {
    library,
    tiles: lib.maps.filter((m) => !keepMap(m)).map((m) => m.id),
    images: [...new Set(goneImages)],
    sounds: lib.sounds.filter((s) => !sounds.includes(s)).map((s) => s.id),
    removed: {
      maps: lib.maps.length - maps.length,
      entries: lib.world.length - world.length,
      handouts: lib.handouts.length - handouts.length,
      encounters: lib.encounters.length - encounters.length,
      adventures: lib.adventures.length - adventures.length,
      scenes: lib.scenes.length - scenes.length,
      art: lib.art.length - art.length,
      sounds: lib.sounds.length - sounds.length,
      creatures: lib.creatures.length - creatures.length,
    },
  };
}

/**
 * Adds or replaces one of the DM's own creatures, checked first. Returns the problems instead when it doesn't
 * check out, so the form can say what to fix.
 */
export function saveCreature<S extends LibrarySound>(lib: Library<S>, draft: unknown): { library: Library<S>; problems: [] } | { library: null; problems: string[] } {
  const r = checkCreature(draft);
  if (!r.creature) return { library: null, problems: r.problems };
  const creature = { ...r.creature, updatedAt: new Date().toISOString() };
  const has = lib.creatures.some((c) => c.id === creature.id);
  const creatures = has ? lib.creatures.map((c) => (c.id === creature.id ? creature : c)) : [...lib.creatures, creature];
  return { library: { ...lib, creatures, updatedAt: creature.updatedAt }, problems: [] };
}

/** Removes a creature from the library. Encounters that fight with it keep their numbers but lose its stat block. */
export function removeCreature<S extends LibrarySound>(lib: Library<S>, id: string): Library<S> {
  return { ...lib, creatures: lib.creatures.filter((c) => c.id !== id), updatedAt: new Date().toISOString() };
}

/** Encounters in the library that fight with a creature, by name: shown before the DM deletes it. */
export const encountersWith = (lib: Library, creatureId: string): string[] => lib.encounters.filter((e) => e.groups.some((g) => homebrewCreatureId(g.monsterId) === creatureId)).map((e) => e.name);

/**
 * Gives a campaign one of the DM's creatures (the newer copy wins), for an encounter or a fight that takes it from
 * the library, so its stat block works in that campaign from then on.
 */
export function keepCreature<C extends LibraryCampaign>(c: C, creature: HomebrewCreature): C {
  return { ...c, creatures: mergeCreatures(c.creatures ?? [], [creature]) };
}

// Library files.

export const LIBRARY_FORMAT = "mimicbox-library";
export const LIBRARY_FORMAT_VERSION = 1;

export interface LibraryFile {
  format: typeof LIBRARY_FORMAT;
  formatVersion: number;
  exportedAt: string;
  /** Everything but sound tracks: sound files stay on this computer, as they do for campaign backups. */
  library: Omit<Library, "sounds">;
  /** Map images, as tiles keyed by map id and then "tx:ty". */
  tiles?: Record<string, Record<string, string>>;
  /** Pictures, keyed by image id. */
  images?: Record<string, string>;
  /** A checksum of the library, tiles and pictures, as campaign backups have, so a damaged file is caught. */
  checksum: string;
}

export class LibraryImportError extends Error {}

export function libraryChecksum(file: { library?: unknown; tiles?: unknown; images?: unknown }): string {
  return fnv1a64([file.library, file.tiles ?? null, file.images ?? null]);
}

export function exportLibrary(lib: Library, tiles?: Record<string, Record<string, string>>, images?: Record<string, string>): LibraryFile {
  const { sounds: _sounds, ...rest } = lib;
  const file = {
    format: LIBRARY_FORMAT,
    formatVersion: LIBRARY_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    library: rest,
    ...(tiles && Object.keys(tiles).length ? { tiles } : {}),
    ...(images && Object.keys(images).length ? { images } : {}),
  } as const;
  return { ...file, checksum: libraryChecksum(file) };
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Reads a library file, checking everything in it. Its things keep the file's ids here; mergeLibrary gives them new ones. */
export function importLibrary(raw: unknown): { library: Library; tiles: Record<string, Record<string, string>>; images: Record<string, string> } {
  if (!isRecord(raw) || raw.format !== LIBRARY_FORMAT) {
    throw new LibraryImportError(isRecord(raw) && raw.format === "mimicbox-campaign" ? "That's a campaign backup, not a library. Import it from your campaigns instead." : "That file isn't a Mimic Box library.");
  }
  if (typeof raw.formatVersion !== "number" || raw.formatVersion < 1) throw new LibraryImportError("The library file has no valid version.");
  if (raw.formatVersion > LIBRARY_FORMAT_VERSION) throw new LibraryImportError("This library was saved by a newer version of Mimic Box. Update the app to open it.");
  if (raw.checksum !== libraryChecksum(raw)) throw new LibraryImportError("This library file was damaged or changed after it was saved, so nothing was imported. Try another copy of the file.");
  if (!isRecord(raw.library)) throw new LibraryImportError("The library file is incomplete, so nothing was imported.");
  const p = readPrepared(raw.library, raw);
  return {
    library: { maps: p.maps, world: p.world, handouts: p.handouts, encounters: p.encounters, adventures: p.adventures, scenes: p.scenes, art: p.art, sounds: [], creatures: p.creatures, updatedAt: new Date().toISOString() },
    tiles: p.tiles,
    images: p.images,
  };
}

/**
 * Adds everything from an imported library to this one, under new ids, exactly as saving it from a campaign would.
 * The plan's tiles and images name the file's ids as `from`, for the studio to store from the file.
 */
export function mergeLibrary<S extends LibrarySound>(lib: Library<S>, imported: Library, newId: () => string): LibrarySave<S> {
  return saveToLibrary(lib, libraryAsCampaign(imported, "library-file"), { ...emptyPick(), ...pickEverything(imported) }, newId);
}
