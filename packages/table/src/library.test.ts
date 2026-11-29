import { describe, expect, it } from "vitest";
import {
  addMap,
  beginScene,
  copyToCampaign,
  countPick,
  createCampaign,
  describeCount,
  emptyPick,
  entriesInside,
  exportCampaign,
  importCampaign,
  placePin,
  removeHandout,
  removeMap,
  runEncounter,
  saveAdventure,
  saveEncounter,
  saveHandout,
  saveScene,
  saveWorldEntry,
  setActiveMap,
  setHandoutRevealed,
  setRevealed,
  setSceneDone,
  startCombat,
  addCombatant,
  addArt,
  endCombat,
  exportCampaign as backup,
  placedByDm,
  playerView,
  displayView,
  saveToken,
  showArt,
  toggleLight,
  withNeeds,
  ART_MAX,
  type HostCampaign,
  type LibraryCampaign,
  type LibraryPick,
} from "./index.js";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";

let n = 0;
const newId = () => `new${++n}`;

function source(): LibraryCampaign & { sounds: { id: string; name: string; loop: boolean; volume: number }[] } {
  let c = createCampaign({ id: "bell", name: "The Sunken Bell", room: "r", key: "k" });
  c = addMap(c, {
    id: "docks",
    name: "docks",
    width: 1000,
    height: 500,
    grid: { size: 100, offsetX: 0, offsetY: 0 },
    revealed: [],
    walls: [3, 4],
    doors: [{ index: 5, open: false }],
    tokens: [
      { id: "wren", name: "Wren", x: 0, y: 0, memberId: "alice", hidden: false, color: "#7FA66B" },
      { id: "statue", name: "Statue", x: 4, y: 2, memberId: null, hidden: false, color: "#C9973F" },
      { id: "spy", name: "Spy", x: 2, y: 1, memberId: null, hidden: true, color: "#D9476B" },
    ],
  });
  c = setRevealed(c, "docks", [{ x: 0, y: 0 }, { x: 1, y: 0 }], true);
  c = placePin(c, "docks", { id: "trap", x: 1, y: 1, label: "Trapdoor", layer: "dm" });
  c = toggleLight(c, "docks", { id: "brazier", x: 2, y: 2, radius: 3 });
  c = addMap(c, { id: "vault", name: "vault", width: 500, height: 500, grid: { size: 100, offsetX: 0, offsetY: 0 }, revealed: [], tokens: [] });
  c = setActiveMap(c, "docks");
  c = saveWorldEntry(c, { id: "ashen", kind: "place", title: "Port Ashen", parentId: null, revealed: true, questStatus: null, blocks: [{ id: "a1", text: "A grey harbour. See [[Mara]].", revealed: true }], image: { id: "img-ashen", revealed: true } });
  c = saveWorldEntry(c, { id: "mara", kind: "person", title: "Mara", parentId: "ashen", revealed: true, questStatus: null, blocks: [{ id: "m1", text: "A ferrywoman.", revealed: true }] });
  c = saveWorldEntry(c, { id: "boat", kind: "place", title: "Mara's boat", parentId: "mara", revealed: false, questStatus: null, blocks: [] });
  c = saveWorldEntry(c, { id: "cult", kind: "faction", title: "The choir", parentId: null, revealed: false, questStatus: null, blocks: [] });
  c = saveHandout(c, { id: "letter", title: "The ferryman's letter", body: "Meet me.", imageId: "img-letter" });
  c = setHandoutRevealed(c, "letter", true);
  c = saveHandout(c, { id: "plan", title: "Villain's plan", body: "Flood it.", imageId: null });
  c = saveEncounter(c, {
    id: "ambush",
    name: "Docks ambush",
    notes: "",
    mapId: "docks",
    groups: [{ id: "g1", name: "Goblin Warrior", count: 2, hidden: false, monsterId: "goblin-warrior", initiativeBonus: 2, hp: 10, hpFormula: "3d6", ac: 15, xp: 50 }],
  });
  c = saveEncounter(c, { id: "vault-fight", name: "Vault guardians", notes: "", mapId: "vault", groups: [] });
  c = saveAdventure(c, { id: "choir", title: "The drowned choir", summary: "The bell is a prison." });
  c = saveScene(c, { adventureId: "choir", id: "arrival", title: "Arrival at the docks", notes: "Mara waits.", mapId: "docks", encounterId: null, handoutIds: ["letter"], entryIds: ["mara"] });
  c = saveScene(c, { adventureId: "choir", id: "pier", title: "Trouble on the pier", notes: "", mapId: null, encounterId: "ambush", handoutIds: [], entryIds: [] });
  c = saveScene(c, { adventureId: null, id: "side", title: "A side quest", notes: "", mapId: "vault", encounterId: "vault-fight", handoutIds: ["plan"], entryIds: ["cult"] });
  c = beginScene(c, "arrival");
  c = setSceneDone(c, "pier", true);
  // A fight in progress, with a creature's token on the docks.
  c = startCombat(c, newId);
  c = addCombatant(c, { id: "cb1", name: "Spy", initiative: 12, hidden: true, hp: { current: 9, max: 9 }, tokenId: "spy" });
  // Scene art, one piece up on the display, and the studio's sounds beside the campaign.
  c = addArt(c, { id: "storm", imageId: "img-storm", caption: "The storm breaks" });
  c = addArt(c, { id: "face", imageId: "img-face", caption: "" });
  c = showArt(c, "storm");
  return { ...c, sounds: [{ id: "rain", name: "Rain on the docks", loop: true, volume: 0.4 }, { id: "bell", name: "The bell tolls", loop: false, volume: 1 }] };
}

const target = (): LibraryCampaign => {
  let c: LibraryCampaign = createCampaign({ id: "salt", name: "The Salt Road", room: "r2", key: "k2" });
  c = saveWorldEntry(c, { id: "own", kind: "place", title: "Saltmarsh", parentId: null, revealed: true, questStatus: null, blocks: [] });
  c = saveAdventure(c, { id: "own-adv", title: "Their own", summary: "" });
  c = saveScene(c, { adventureId: "own-adv", id: "own-scene", title: "Their scene", notes: "", mapId: null, encounterId: null, handoutIds: [], entryIds: [] });
  c = saveScene(c, { adventureId: null, id: "own-loose", title: "Their loose scene", notes: "", mapId: null, encounterId: null, handoutIds: [], entryIds: [] });
  return c;
};

const pick = (p: Partial<LibraryPick>): LibraryPick => ({ ...emptyPick(), ...p });
const ids = (c: LibraryCampaign) =>
  [
    ...(c.maps ?? []).flatMap((m) => [m.id, ...m.tokens.map((t) => t.id), ...(m.pins ?? []).map((p) => p.id), ...(m.lights ?? []).map((l) => l.id)]),
    ...(c.world ?? []).flatMap((e) => [e.id, ...e.blocks.map((b) => b.id), e.image?.id]),
    ...(c.handouts ?? []).flatMap((h) => [h.id, h.imageId]),
    ...(c.encounters ?? []).flatMap((e) => [e.id, ...e.groups.map((g) => g.id)]),
    ...(c.adventures ?? []).map((a) => a.id),
    ...(c.scenes ?? []).map((s) => s.id),
    ...(c.art ?? []).flatMap((a) => [a.id, a.imageId]),
    ...((c as LibraryCampaign).sounds ?? []).map((s) => s.id),
  ].filter((x): x is string => !!x);

describe("copying to another campaign", () => {
  it("gives every copy and everything inside it a new id, and leaves the source unchanged", () => {
    const s = source();
    const before = JSON.stringify(s);
    const everything = pick({ maps: ["docks", "vault"], entries: ["ashen", "mara", "boat", "cult"], handouts: ["letter", "plan"], encounters: ["ambush", "vault-fight"], adventures: ["choir"], scenes: ["side"], art: ["storm", "face"], sounds: ["rain", "bell"] });
    const r = copyToCampaign(s, target(), everything, newId);
    expect(JSON.stringify(s)).toBe(before);
    const sourceIds = new Set(ids(s));
    const added = ids(r.campaign).filter((id) => !ids(target()).includes(id));
    expect(added.length).toBeGreaterThan(20);
    for (const id of added) expect(sourceIds.has(id)).toBe(false);
    expect(new Set(added).size).toBe(added.length);
    expect(r.copied).toEqual({ maps: 2, entries: 4, handouts: 2, encounters: 2, adventures: 1, scenes: 3, art: 2, sounds: 2, creatures: 0 });
    expect(r.dropped).toEqual(["The docks map leaves out 1 creature from a fight (Spy)."]);
  });

  it("rewires links between copies: encounter to map, scene to map, fight, handouts and pages, entry to parent", () => {
    const r = copyToCampaign(source(), target(), withNeeds(source(), pick({ adventures: ["choir"] })), newId);
    const c = r.campaign;
    const docks = c.maps!.find((m) => m.name === "docks")!;
    const ambush = c.encounters!.find((e) => e.name === "Docks ambush")!;
    const letter = c.handouts!.find((h) => h.title === "The ferryman's letter")!;
    const mara = c.world!.find((e) => e.title === "Mara")!;
    const ashen = c.world!.find((e) => e.title === "Port Ashen")!;
    const choir = c.adventures!.find((a) => a.title === "The drowned choir")!;
    expect(ambush.mapId).toBe(docks.id);
    const arrival = c.scenes!.find((x) => x.title === "Arrival at the docks")!;
    const pier = c.scenes!.find((x) => x.title === "Trouble on the pier")!;
    expect(arrival).toMatchObject({ mapId: docks.id, handoutIds: [letter.id], entryIds: [mara.id], adventureId: choir.id, done: false });
    expect(pier).toMatchObject({ encounterId: ambush.id, adventureId: choir.id, done: false });
    // Only Mara was needed, not the place she sits in, so her copy is at the top.
    expect(ashen).toBeUndefined();
    expect(mara.parentId).toBeNull();
    expect(c.world!.find((e) => e.title === "Mara's boat")).toBeUndefined();
    expect(r.dropped).toEqual(["The docks map leaves out 1 creature from a fight (Spy)."]);
  });

  it("keeps a copied entry's parent when the parent comes too, and copies exactly the entries chosen", () => {
    expect(entriesInside(source().world!, "ashen")).toEqual(["mara", "boat"]);
    expect(entriesInside(source().world!, "boat")).toEqual([]);
    const withInside = copyToCampaign(source(), target(), pick({ entries: ["ashen", ...entriesInside(source().world!, "ashen")] }), newId).campaign.world!;
    expect(withInside.map((e) => e.title)).toEqual(["Saltmarsh", "Port Ashen", "Mara", "Mara's boat"]);
    const ashen = withInside.find((e) => e.title === "Port Ashen")!;
    expect(withInside.find((e) => e.title === "Mara")!.parentId).toBe(ashen.id);
    expect(withInside.find((e) => e.title === "Port Ashen")!.blocks[0]!.text).toBe("A grey harbour. See [[Mara]]."); // links stay by title
    const alone = copyToCampaign(source(), target(), pick({ entries: ["ashen", "boat"] }), newId).campaign.world!;
    expect(alone.map((e) => e.title)).toEqual(["Saltmarsh", "Port Ashen", "Mara's boat"]);
    expect(alone.at(-1)!.parentId).toBeNull(); // Mara stayed behind, so her boat is at the top
    expect(countPick(source(), pick({ entries: ["ashen", "boat"] })).entries).toBe(2);
  });

  it("drops links to things left behind, and says so", () => {
    const r = copyToCampaign(source(), target(), pick({ encounters: ["ambush"], scenes: ["side"] }), newId);
    expect(r.campaign.encounters!.at(-1)!.mapId).toBeNull();
    const side = r.campaign.scenes!.find((s) => s.title === "A side quest")!;
    expect(side).toMatchObject({ mapId: null, encounterId: null, handoutIds: [], entryIds: [] });
    expect(side.adventureId ?? null).toBeNull();
    expect(r.dropped).toEqual([
      "Docks ambush runs on whatever map is up: its map wasn't copied.",
      "A side quest leaves out its map and its fight and 1 handout and 1 world page, which weren't copied.",
    ]);
    // A scene copied without its adventure joins the scenes in no adventure.
    const pier = copyToCampaign(source(), target(), pick({ scenes: ["pier"] }), newId).campaign.scenes!.find((s) => s.title === "Trouble on the pier")!;
    expect(pier.adventureId ?? null).toBeNull();
  });

  it("carries pictures and map tiles under new ids", () => {
    const r = copyToCampaign(source(), target(), pick({ maps: ["docks"], entries: ["ashen"], handouts: ["letter", "plan"] }), newId);
    const docks = r.campaign.maps!.find((m) => m.name === "docks")!;
    expect(r.tiles).toEqual([{ from: "docks", to: docks.id }]);
    const ashen = r.campaign.world!.find((e) => e.title === "Port Ashen")!;
    const letter = r.campaign.handouts!.find((h) => h.title === "The ferryman's letter")!;
    expect(r.images).toEqual([
      { from: "img-ashen", to: ashen.image!.id },
      { from: "img-letter", to: letter.imageId },
    ]);
    expect(r.campaign.handouts!.find((h) => h.title === "Villain's plan")!.imageId).toBeNull();
  });

  it("arrives hidden from players, with nothing revealed, explored or active", () => {
    const r = copyToCampaign(source(), target(), withNeeds(source(), pick({ maps: ["docks", "vault"], entries: ["ashen", "boat"], adventures: ["choir"], scenes: ["side"] })), newId);
    const c = r.campaign;
    for (const m of c.maps!) expect(m.revealed).toEqual([]);
    for (const e of c.world!.filter((x) => x.id !== "own")) {
      expect(e.revealed).toBe(false);
      expect(e.blocks.every((b) => !b.revealed)).toBe(true);
      if (e.image) expect(e.image.revealed).toBe(false);
    }
    for (const h of c.handouts!) expect(h).toMatchObject({ revealed: false, revealedAt: null });
    for (const s of c.scenes!) expect(s.done).toBe(false);
    expect(c.activeMapId ?? null).toBeNull();
    expect(c.currentSceneId ?? null).toBeNull();
    expect(c.combat ?? null).toBeNull();
  });

  it("leaves the party's tokens and the fight's tokens behind, and keeps the DM's own map work", () => {
    const docks = copyToCampaign(source(), target(), pick({ maps: ["docks"] }), newId).campaign.maps![0]!;
    expect(docks.tokens.map((t) => t.name)).toEqual(["Statue"]);
    expect(docks.walls).toEqual([3, 4]);
    expect(docks.doors).toEqual([{ index: 5, open: false }]);
    expect(docks.pins!.map((p) => p.label)).toEqual(["Trapdoor"]);
    expect(docks.lights!.map((l) => l.radius)).toEqual([3]);
  });

  it("adds an adventure after the target's own, its scenes in order, and keeps the target's plan", () => {
    const c = copyToCampaign(source(), target(), pick({ adventures: ["choir"], scenes: ["side"] }), newId).campaign;
    expect(c.adventures!.map((a) => a.title)).toEqual(["Their own", "The drowned choir"]);
    expect(c.scenes!.map((s) => s.title)).toEqual(["Their scene", "Arrival at the docks", "Trouble on the pier", "Their loose scene", "A side quest"]);
  });

  it("works in the target: deleting the source's things leaves the copies, and the copied encounter runs on its map", () => {
    let s: HostCampaign = source();
    let c = copyToCampaign(s, target(), withNeeds(s, pick({ encounters: ["ambush"] })), newId).campaign;
    s = removeHandout(removeMap(s, "docks"), "letter");
    const ambush = c.encounters![0]!;
    c = runEncounter(c, ambush.id, { initiative: () => 10, hp: (g) => g.hp }, newId);
    expect(c.activeMapId).toBe(ambush.mapId);
    expect(c.maps![0]!.tokens.map((t) => t.name).sort()).toEqual(["Goblin Warrior 1", "Goblin Warrior 2", "Statue"]);
    expect(c.combat!.combatants.map((x) => x.name)).toEqual(["Goblin Warrior 1", "Goblin Warrior 2"]);
  });

  it("survives a backup of the target", () => {
    const c = copyToCampaign(source(), target(), withNeeds(source(), pick({ adventures: ["choir"] })), newId).campaign;
    const back = importCampaign(JSON.parse(JSON.stringify(exportCampaign(c, {}, { [c.world!.at(-1)!.image?.id ?? "x"]: "data:image/png;base64,AAAA" }))), content, { room: "r3", key: "k3" }).campaign;
    expect(back.scenes!.map((s) => [s.title, s.mapId, s.encounterId])).toEqual(c.scenes!.map((s) => [s.title, s.mapId, s.encounterId]));
  });

  it("refuses to copy a campaign into itself", () => {
    const s = source();
    expect(copyToCampaign(s, s, pick({ maps: ["docks"] }), newId).campaign).toBe(s);
  });

  it("ticks what chosen encounters and scenes use", () => {
    const p = withNeeds(source(), pick({ adventures: ["choir"] }));
    expect(p).toMatchObject({ maps: ["docks"], encounters: ["ambush"], handouts: ["letter"], entries: ["mara"] });
    expect(withNeeds(source(), pick({ encounters: ["vault-fight"] })).maps).toEqual(["vault"]);
  });

  it("describes what was copied in words", () => {
    const none = { maps: 0, entries: 0, handouts: 0, encounters: 0, adventures: 0, scenes: 0, art: 0, sounds: 0, creatures: 0 };
    expect(describeCount({ ...none, maps: 1, entries: 2, encounters: 1, adventures: 1, scenes: 3 })).toBe("1 map, 2 world entries, 1 encounter and 1 adventure with 3 scenes");
    expect(describeCount({ ...none, handouts: 1, scenes: 2 })).toBe("1 handout and 2 scenes");
    expect(describeCount({ ...none, maps: 1, art: 1, sounds: 2 })).toBe("1 map, 1 picture for the table and 2 sounds");
    expect(describeCount({ ...none, art: 3 })).toBe("3 pictures for the table");
    expect(describeCount({ ...none, sounds: 1 })).toBe("1 sound");
    expect(describeCount({ ...none, encounters: 1, creatures: 2 })).toBe("1 encounter and 2 of your creatures");
    expect(describeCount(none)).toBe("nothing");
  });

  it("copies scene art with its picture under a new id, never up on the display", () => {
    let t = addArt(target(), { id: "own-art", imageId: "img-own", caption: "Their own" });
    t = showArt(t, "own-art");
    const r = copyToCampaign(source(), t, pick({ art: ["storm", "face"] }), newId);
    const art = r.campaign.art!;
    expect(art.map((a) => a.caption)).toEqual(["Their own", "The storm breaks", ""]);
    const [, storm, face] = art;
    expect([storm!.id, face!.id, storm!.imageId, face!.imageId].some((x) => ["storm", "face", "img-storm", "img-face"].includes(x))).toBe(false);
    expect(r.images).toEqual([
      { from: "img-storm", to: storm!.imageId },
      { from: "img-face", to: face!.imageId },
    ]);
    // The target keeps its own picture up; a copy into a campaign showing nothing shows nothing.
    expect(r.campaign.shownArtId).toBe("own-art");
    expect(copyToCampaign(source(), target(), pick({ art: ["storm"] }), newId).campaign.shownArtId ?? null).toBeNull();
    expect(r.copied.art).toBe(2);
    expect(countPick(source(), pick({ art: ["storm"], sounds: ["rain"] }))).toMatchObject({ art: 1, sounds: 1 });
  });

  it("stops at the table's limit of pictures, and says which stayed behind", () => {
    let t = target();
    for (let i = 0; i < ART_MAX - 1; i++) t = addArt(t, { id: `a${i}`, imageId: `i${i}`, caption: `Picture ${i}` });
    const r = copyToCampaign(source(), t, pick({ art: ["storm", "face"] }), newId);
    expect(r.campaign.art).toHaveLength(ART_MAX);
    expect(r.copied.art).toBe(1);
    expect(r.images).toHaveLength(1);
    expect(r.dropped).toEqual([`A picture for the table wasn't copied: The Salt Road already has ${ART_MAX} pictures for the table.`]);
  });

  it("copies sounds under new ids with their settings, and names the files to copy", () => {
    const r = copyToCampaign(source(), { ...target(), sounds: [{ id: "own-sound", name: "Wind" }] }, pick({ sounds: ["rain"] }), newId);
    const sounds = r.campaign.sounds!;
    expect(sounds.map((s) => s.name)).toEqual(["Wind", "Rain on the docks"]);
    expect(sounds[1]).toMatchObject({ loop: true, volume: 0.4 });
    expect(sounds[1]!.id).not.toBe("rain");
    expect(r.sounds).toEqual([{ from: "rain", to: sounds[1]!.id }]);
    expect(r.copied.sounds).toBe(1);
    // Nothing about sound is added to a campaign that had none and got none.
    expect("sounds" in copyToCampaign(source(), target(), pick({ maps: ["vault"] }), newId).campaign).toBe(false);
  });

  it("leaves behind creatures a finished fight left on the map, but keeps those the DM has moved in Prepare", () => {
    let s = endCombat(source());
    s = runEncounter(s, "ambush", { initiative: () => 10, hp: (g) => g.hp }, newId);
    s = endCombat(s);
    const docks = () => s.maps!.find((m) => m.id === "docks")!;
    expect(docks().tokens.filter((t) => t.fight).map((t) => t.name)).toEqual(["Goblin Warrior 1", "Goblin Warrior 2"]);
    const copy = () => copyToCampaign(s, target(), pick({ maps: ["docks"] }), newId);
    // The fight is over, so the spy (placed by the DM) comes along; the goblins the fight brought don't.
    expect(copy().campaign.maps![0]!.tokens.map((t) => t.name)).toEqual(["Statue", "Spy"]);
    expect(copy().dropped).toEqual(["The docks map leaves out 2 creatures from a fight (Goblin Warrior 1 and Goblin Warrior 2)."]);
    // The DM moves one goblin in Prepare: it is part of the prepared map now.
    const goblin = docks().tokens.find((t) => t.name === "Goblin Warrior 1")!;
    s = saveToken(s, "docks", { ...placedByDm(goblin), x: 6, y: 3 });
    expect(copy().campaign.maps![0]!.tokens.map((t) => t.name)).toEqual(["Statue", "Spy", "Goblin Warrior 1"]);
    expect(copy().campaign.maps![0]!.tokens.every((t) => !t.fight)).toBe(true);
  });

  it("keeps the fight mark through a backup, checks it, and never sends it to players or the display", () => {
    let s = runEncounter(endCombat(source()), "ambush", { initiative: () => 10, hp: (g) => g.hp }, newId);
    s = setRevealed(s, "docks", [{ x: 5, y: 2 }, { x: 6, y: 2 }], true);
    const file = JSON.parse(JSON.stringify(backup(s, {}, {})));
    const tokens = file.campaign.maps[0].tokens as Record<string, unknown>[];
    tokens.find((t) => t.name === "Statue")!.fight = "yes"; // not true: dropped
    tokens.find((t) => t.name === "Wren")!.fight = true; // a party token is never a fight's creature
    file.checksum = undefined;
    const back = importCampaign(file, content, { room: "r3", key: "k3" }).campaign.maps!.find((m) => m.name === "docks")!;
    expect(back.tokens.filter((t) => t.fight).map((t) => t.name)).toEqual(["Goblin Warrior 1", "Goblin Warrior 2"]);
    // Old campaigns have no mark at all, and their tokens import unchanged.
    expect(back.tokens.find((t) => t.name === "Statue")).not.toHaveProperty("fight");
    const sent = [JSON.stringify(playerView(s, new Set(), content, "alice")), JSON.stringify(displayView(s, new Set(), content))];
    for (const text of sent) {
      expect(text).toContain("Goblin Warrior 1");
      expect(text).not.toContain('"fight"');
    }
  });
});
