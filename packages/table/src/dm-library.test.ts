import { describe, expect, it } from "vitest";
import { blankCreature, creatureMonster, srdContent as content, type HomebrewCreature } from "@mimicbox/ruleset-dnd5e";
import {
  addArt,
  addFromLibrary,
  addMap,
  createCampaign,
  emptyLibrary,
  emptyPick,
  encountersWith,
  exportCampaign,
  exportLibrary,
  importCampaign,
  importLibrary,
  keepCreature,
  libraryChecksum,
  mergeLibrary,
  pickEverything,
  removeCreature,
  removeFromLibrary,
  runEncounter,
  saveAdventure,
  saveCreature,
  saveEncounter,
  saveHandout,
  saveScene,
  saveToLibrary,
  saveWorldEntry,
  setHandoutRevealed,
  setRevealed,
  withNeeds,
  LibraryImportError,
  type Library,
  type LibraryCampaign,
  type LibraryPick,
} from "./index.js";

let n = 0;
const newId = () => `n${++n}`;
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const pick = (p: Partial<LibraryPick>): LibraryPick => ({ ...emptyPick(), ...p });

const hag = (): HomebrewCreature => ({
  ...blankCreature("hag"),
  name: "Bog hag",
  cr: "3",
  ac: 15,
  hp: "8d8+16",
  initiative: 2,
  actions: [{ section: "Actions", name: "Claws", attack: 5, damage: "2d6+3", text: "Slashing damage." }],
  updatedAt: "2026-11-01T00:00:00.000Z",
});

/** A campaign with a revealed map, a revealed handout and page, and an encounter with the DM's own creature. */
function bell(): LibraryCampaign {
  let c: LibraryCampaign = createCampaign({ id: "bell", name: "The Sunken Bell", room: "r", key: "k" });
  c = addMap(c, {
    id: "docks",
    name: "The docks",
    width: 500,
    height: 500,
    grid: { size: 100, offsetX: 0, offsetY: 0 },
    revealed: [],
    tokens: [
      { id: "wren", name: "Wren", x: 0, y: 0, memberId: "alice", hidden: false, color: "#7FA66B" },
      { id: "statue", name: "Statue", x: 2, y: 2, memberId: null, hidden: false, color: "#C9973F" },
    ],
  });
  c = setRevealed(c, "docks", [{ x: 0, y: 0 }], true);
  c = saveHandout(c, { id: "letter", title: "A wet letter", body: "Meet me.", imageId: "img-letter" });
  c = setHandoutRevealed(c, "letter", true);
  c = saveWorldEntry(c, { id: "mara", kind: "person", title: "Mara", parentId: null, revealed: true, questStatus: null, blocks: [{ id: "b", text: "A ferrywoman.", revealed: true }], image: { id: "img-mara", revealed: true } });
  c = keepCreature(c, hag());
  c = saveEncounter(c, {
    id: "swamp",
    name: "Swamp ambush",
    notes: "",
    mapId: "docks",
    groups: [
      { id: "g1", name: "Bog hag", count: 1, hidden: true, monsterId: "home:hag", initiativeBonus: 2, hp: 52, hpFormula: "8d8+16", ac: 15, xp: 700 },
      { id: "g2", name: "Goblin Warrior", count: 2, hidden: false, monsterId: "goblin-warrior", initiativeBonus: 2, hp: 10, hpFormula: "3d6", ac: 15, xp: 50 },
    ],
  });
  c = addArt(c, { id: "storm", imageId: "img-storm", caption: "The storm" });
  return { ...c, sounds: [{ id: "rain", name: "Rain" }] };
}

describe("the DM's library", () => {
  it("saves things from a campaign as hidden copies with new ids, and the creatures their encounters use", () => {
    const src = bell();
    const before = structuredClone(src);
    const p = withNeeds(src, pick({ encounters: ["swamp"], handouts: ["letter"], entries: ["mara"], art: ["storm"], sounds: ["rain"] }));
    expect(p.maps).toEqual(["docks"]);
    expect(p.creatures).toEqual(["hag"]);
    const r = saveToLibrary(emptyLibrary(), src, p, newId);
    const lib = r.library;
    expect(lib.maps).toHaveLength(1);
    expect(lib.maps[0]!.id).not.toBe("docks");
    expect(lib.maps[0]!.revealed).toEqual([]);
    expect(lib.maps[0]!.tokens.map((t) => t.name)).toEqual(["Statue"]);
    expect(lib.encounters[0]!.mapId).toBe(lib.maps[0]!.id);
    expect(lib.handouts[0]).toMatchObject({ title: "A wet letter", revealed: false });
    expect(lib.world[0]!.image).toMatchObject({ revealed: false });
    expect(lib.creatures.map((c) => c.id)).toEqual(["hag"]);
    expect(lib.sounds.map((s) => s.name)).toEqual(["Rain"]);
    expect(r.tiles).toEqual([{ from: "docks", to: lib.maps[0]!.id }]);
    expect(r.images.map((i) => i.from).sort()).toEqual(["img-letter", "img-mara", "img-storm"]);
    expect(r.sounds.map((s) => s.from)).toEqual(["rain"]);
    expect(r.copied).toMatchObject({ maps: 1, encounters: 1, creatures: 1 });
    // The campaign is untouched.
    expect(src).toEqual(before);
  });

  it("adds things to a campaign hidden, and an encounter brings its creatures, so it runs with their stat blocks", () => {
    const lib = saveToLibrary(emptyLibrary(), bell(), withNeeds(bell(), pick({ encounters: ["swamp"] })), newId).library;
    let road: LibraryCampaign = createCampaign({ id: "road", name: "The Salt Road", room: "r2", key: "k2" });
    const r = addFromLibrary(lib, road, withNeeds({ ...emptyLibraryCampaign(lib) }, pick({ encounters: [lib.encounters[0]!.id] })), newId);
    road = r.campaign;
    expect(road.creatures?.map((c) => c.name)).toEqual(["Bog hag"]);
    expect(road.maps![0]!.id).not.toBe(lib.maps[0]!.id);
    expect(road.encounters![0]!.mapId).toBe(road.maps![0]!.id);
    expect(road.activeMapId ?? null).toBeNull();
    // Running it puts the DM's creature in the fight, hidden, pointing at its stat block.
    const fought = runEncounter(road, road.encounters![0]!.id, { initiative: (b) => 10 + b, hp: (g) => g.hp }, newId);
    const hagInFight = fought.combat!.combatants.find((c) => c.name === "Bog hag")!;
    expect(hagInFight).toMatchObject({ monsterId: "home:hag", hidden: true, hp: { current: 52, max: 52 }, ac: 15, initiative: 12 });
    const statBlock = creatureMonster(fought.creatures!.find((c) => `home:${c.id}` === hagInFight.monsterId)!);
    expect(statBlock.sections[0]!.entries[0]!.name).toBe("Claws");
  });

  it("keeps the newer copy of a creature that both sides have", () => {
    const newer = { ...hag(), name: "Bog hag, improved", updatedAt: "2026-11-20T00:00:00.000Z" };
    const lib = { ...emptyLibrary(), creatures: [newer] };
    const r = addFromLibrary(lib, bell(), pick({ creatures: ["hag"] }), newId);
    expect(r.campaign.creatures!.map((c) => c.name)).toEqual(["Bog hag, improved"]);
    // Saving the older one back doesn't overwrite the library's newer one.
    expect(saveToLibrary(lib, bell(), pick({ creatures: ["hag"] }), newId).library.creatures.map((c) => c.name)).toEqual(["Bog hag, improved"]);
  });

  it("says when an encounter's creature has no stat block to bring", () => {
    const src = { ...bell(), creatures: [] };
    const r = saveToLibrary(emptyLibrary(), src, pick({ encounters: ["swamp"] }), newId);
    expect(r.dropped).toEqual(["Swamp ambush runs on whatever map is up: its map wasn't copied.", "Swamp ambush has no stat block for Bog hag: that creature wasn't copied."]);
  });

  it("removes things, unlinking what used them and naming the files nothing uses now", () => {
    let src = bell();
    src = saveAdventure(src, { id: "adv", title: "The choir", summary: "" });
    src = saveScene(src, { adventureId: "adv", id: "s1", title: "Arrival", notes: "", mapId: "docks", encounterId: "swamp", handoutIds: ["letter"], entryIds: ["mara"] });
    const lib = saveToLibrary(emptyLibrary(), src, { ...withNeeds(src, pick({ adventures: ["adv"] })), art: ["storm"], sounds: ["rain"] }, newId).library;
    const map = lib.maps[0]!;
    const r = removeFromLibrary(lib, pick({ maps: [map.id], handouts: [lib.handouts[0]!.id], art: [lib.art[0]!.id], sounds: [lib.sounds[0]!.id], creatures: ["hag"] }));
    expect(r.library.maps).toEqual([]);
    expect(r.library.encounters[0]!.mapId).toBeNull();
    expect(r.library.scenes[0]).toMatchObject({ mapId: null, handoutIds: [], entryIds: [lib.world[0]!.id], encounterId: lib.encounters[0]!.id });
    expect(r.tiles).toEqual([map.id]);
    expect(r.images.sort()).toEqual([lib.handouts[0]!.imageId, lib.art[0]!.imageId].sort());
    expect(r.sounds).toEqual([lib.sounds[0]!.id]);
    // The hag stays while an encounter still fights with her.
    expect(r.library.creatures.map((c) => c.id)).toEqual(["hag"]);
    expect(r.removed).toMatchObject({ maps: 1, handouts: 1, art: 1, sounds: 1, creatures: 0 });
    // Removing an adventure takes its scenes.
    const gone = removeFromLibrary(r.library, pick({ adventures: [lib.adventures[0]!.id], encounters: [lib.encounters[0]!.id], creatures: ["hag"] })).library;
    expect(gone).toMatchObject({ adventures: [], scenes: [], encounters: [], creatures: [] });
  });

  it("saves the DM's creatures only when they check out", () => {
    const bad = saveCreature(emptyLibrary(), { ...hag(), name: "", ac: 99 });
    expect(bad.library).toBeNull();
    expect(bad.problems).toEqual(["Give the creature a name.", "Armor class must be a whole number from 1 to 40."]);
    let lib = saveCreature(emptyLibrary(), hag()).library!;
    lib = saveCreature(lib, { ...hag(), name: "Bog hag elder" }).library!;
    expect(lib.creatures.map((c) => c.name)).toEqual(["Bog hag elder"]);
    expect(lib.creatures[0]!.updatedAt > hag().updatedAt).toBe(true);
    lib = saveToLibrary(lib, bell(), pick({ encounters: ["swamp"] }), newId).library;
    expect(encountersWith(lib, "hag")).toEqual(["Swamp ambush"]);
    expect(removeCreature(lib, "hag").creatures).toEqual([]);
  });
});

/** The library seen as a campaign, for withNeeds in a test. */
function emptyLibraryCampaign(lib: Library): LibraryCampaign {
  return { ...createCampaign({ id: "library", name: "your library", room: "", key: "" }), ...lib };
}

describe("library files", () => {
  const filled = () => saveToLibrary(emptyLibrary(), bell(), { ...withNeeds(bell(), pick({ encounters: ["swamp"], handouts: ["letter"], entries: ["mara"] })), art: ["storm"], sounds: ["rain"] }, newId).library;
  const files = (lib: Library) => ({
    tiles: Object.fromEntries(lib.maps.map((m) => [m.id, { "0:0": PNG }])),
    images: Object.fromEntries([...lib.handouts.map((h) => h.imageId!), ...lib.world.map((e) => e.image!.id), ...lib.art.map((a) => a.imageId)].map((id) => [id, PNG])),
  });

  it("round-trip everything but sounds, which stay on this computer", () => {
    const lib = filled();
    const { tiles, images } = files(lib);
    const file = JSON.parse(JSON.stringify(exportLibrary(lib, tiles, images)));
    expect(file).toMatchObject({ format: "mimicbox-library", formatVersion: 1 });
    expect(JSON.stringify(file)).not.toContain("Rain");
    const back = importLibrary(file);
    expect(back.library.maps.map(({ id, name, tokens, revealed }) => ({ id, name, tokens, revealed }))).toEqual(lib.maps.map(({ id, name, tokens, revealed }) => ({ id, name, tokens, revealed })));
    expect(back.library.encounters).toEqual(lib.encounters);
    expect(back.library.handouts).toEqual(lib.handouts);
    expect(back.library.world).toEqual(lib.world);
    expect(back.library.art).toEqual(lib.art);
    expect(back.library.creatures).toEqual(lib.creatures);
    expect(back.library.sounds).toEqual([]);
    expect(back.tiles).toEqual(tiles);
    expect(back.images).toEqual(images);
  });

  it("are checked: a damaged or edited file is refused", () => {
    const lib = filled();
    const file = exportLibrary(lib, files(lib).tiles, files(lib).images);
    expect(file.checksum).toBe(libraryChecksum(file));
    expect(file.checksum).toMatch(/^fnv1a64:[0-9a-f]{16}$/);
    const edited = JSON.parse(JSON.stringify(file));
    edited.library.handouts[0].title = "Changed";
    expect(() => importLibrary(edited)).toThrow(/damaged or changed/);
    const cut = JSON.parse(JSON.stringify(file));
    delete cut.checksum;
    expect(() => importLibrary(cut)).toThrow(LibraryImportError);
  });

  it("refuse newer versions and other files, with a clear message", () => {
    const file = exportLibrary(filled());
    const newer = { ...file, formatVersion: 2 };
    expect(() => importLibrary({ ...newer, checksum: libraryChecksum(newer) })).toThrow("This library was saved by a newer version of Mimic Box. Update the app to open it.");
    expect(() => importLibrary(exportCampaign(bell()))).toThrow(/campaign backup, not a library/);
    expect(() => importLibrary({ format: "mimicbox-character" })).toThrow("That file isn't a Mimic Box library.");
    expect(() => importLibrary("hello")).toThrow(LibraryImportError);
  });

  it("drop what doesn't check out, and keep the rest", () => {
    const lib = filled();
    const raw = JSON.parse(JSON.stringify(exportLibrary(lib)));
    raw.library.creatures.push({ id: "bad", name: "", ac: 0 });
    raw.library.maps.push({ id: "broken" });
    raw.library.handouts.push({ id: 3 });
    raw.checksum = libraryChecksum(raw);
    const back = importLibrary(raw);
    expect(back.library.creatures.map((c) => c.id)).toEqual(["hag"]);
    expect(back.library.maps).toHaveLength(1);
    expect(back.library.handouts).toHaveLength(1);
    // Pictures missing from the file: the handout and page keep their text.
    expect(back.library.handouts[0]!.imageId).toBeNull();
  });

  it("merge into the library here under new ids, so importing a friend's library never replaces yours", () => {
    const mine = saveToLibrary(emptyLibrary(), bell(), pick({ handouts: ["letter"] }), newId).library;
    const theirs = importLibrary(JSON.parse(JSON.stringify(exportLibrary(filled(), files(filled()).tiles, files(filled()).images)))).library;
    const r = mergeLibrary(mine, theirs, newId);
    expect(r.library.handouts).toHaveLength(2);
    expect(r.library.maps).toHaveLength(1);
    expect(r.library.maps[0]!.id).not.toBe(theirs.maps[0]!.id);
    expect(r.library.encounters[0]!.mapId).toBe(r.library.maps[0]!.id);
    expect(r.tiles).toEqual([{ from: theirs.maps[0]!.id, to: r.library.maps[0]!.id }]);
    expect(r.library.creatures.map((c) => c.id)).toEqual(["hag"]);
    expect(pickEverything(r.library).handouts).toHaveLength(2);
  });

  it("campaign backups keep the campaign's creatures", () => {
    const { campaign } = importCampaign(JSON.parse(JSON.stringify(exportCampaign(bell()))), content, { room: "r", key: "k" });
    expect(campaign.creatures?.map((c) => c.name)).toEqual(["Bog hag"]);
  });
});
