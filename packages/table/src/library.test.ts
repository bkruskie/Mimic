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
  toggleLight,
  withNeeds,
  type HostCampaign,
  type LibraryPick,
} from "./index.js";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";

let n = 0;
const newId = () => `new${++n}`;

function source(): HostCampaign {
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
  return c;
}

const target = () => {
  let c = createCampaign({ id: "salt", name: "The Salt Road", room: "r2", key: "k2" });
  c = saveWorldEntry(c, { id: "own", kind: "place", title: "Saltmarsh", parentId: null, revealed: true, questStatus: null, blocks: [] });
  c = saveAdventure(c, { id: "own-adv", title: "Their own", summary: "" });
  c = saveScene(c, { adventureId: "own-adv", id: "own-scene", title: "Their scene", notes: "", mapId: null, encounterId: null, handoutIds: [], entryIds: [] });
  c = saveScene(c, { adventureId: null, id: "own-loose", title: "Their loose scene", notes: "", mapId: null, encounterId: null, handoutIds: [], entryIds: [] });
  return c;
};

const pick = (p: Partial<LibraryPick>): LibraryPick => ({ ...emptyPick(), ...p });
const ids = (c: HostCampaign) =>
  [
    ...(c.maps ?? []).flatMap((m) => [m.id, ...m.tokens.map((t) => t.id), ...(m.pins ?? []).map((p) => p.id), ...(m.lights ?? []).map((l) => l.id)]),
    ...(c.world ?? []).flatMap((e) => [e.id, ...e.blocks.map((b) => b.id), e.image?.id]),
    ...(c.handouts ?? []).flatMap((h) => [h.id, h.imageId]),
    ...(c.encounters ?? []).flatMap((e) => [e.id, ...e.groups.map((g) => g.id)]),
    ...(c.adventures ?? []).map((a) => a.id),
    ...(c.scenes ?? []).map((s) => s.id),
  ].filter((x): x is string => !!x);

describe("copying to another campaign", () => {
  it("gives every copy and everything inside it a new id, and leaves the source unchanged", () => {
    const s = source();
    const before = JSON.stringify(s);
    const everything = pick({ maps: ["docks", "vault"], entries: ["ashen", "mara", "boat", "cult"], handouts: ["letter", "plan"], encounters: ["ambush", "vault-fight"], adventures: ["choir"], scenes: ["side"] });
    const r = copyToCampaign(s, target(), everything, newId);
    expect(JSON.stringify(s)).toBe(before);
    const sourceIds = new Set(ids(s));
    const added = ids(r.campaign).filter((id) => !ids(target()).includes(id));
    expect(added.length).toBeGreaterThan(20);
    for (const id of added) expect(sourceIds.has(id)).toBe(false);
    expect(new Set(added).size).toBe(added.length);
    expect(r.copied).toEqual({ maps: 2, entries: 4, handouts: 2, encounters: 2, adventures: 1, scenes: 3 });
    expect(r.dropped).toEqual([]);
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
    expect(r.dropped).toEqual([]);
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
    let s = source();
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
    expect(describeCount({ maps: 1, entries: 2, handouts: 0, encounters: 1, adventures: 1, scenes: 3 })).toBe("1 map, 2 world entries, 1 encounter and 1 adventure with 3 scenes");
    expect(describeCount({ maps: 0, entries: 0, handouts: 1, encounters: 0, adventures: 0, scenes: 2 })).toBe("1 handout and 2 scenes");
    expect(describeCount({ maps: 0, entries: 0, handouts: 0, encounters: 0, adventures: 0, scenes: 0 })).toBe("nothing");
  });
});
