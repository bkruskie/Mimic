import { srdContent as content } from "@mimicbox/ruleset-dnd5e";
import { describe, expect, it } from "vitest";
import {
  addMap,
  adventureScenes,
  currentAdventure,
  finishedAdventure,
  moveAdventure,
  removeAdventure,
  saveAdventure,
  setSceneAdventure,
  beginScene,
  createCampaign,
  currentScene,
  displayView,
  exportCampaign,
  importCampaign,
  logChanges,
  moveScene,
  nextScene,
  playerView,
  removeMap,
  removeScene,
  runningSession,
  saveHandout,
  saveScene,
  setSceneDone,
  startSession,
  type HostCampaign,
  type Scene,
} from "./index.js";

const scene = (id: string, title: string, extra: Partial<Scene> = {}): Omit<Scene, "done"> => ({ id, title, notes: "", mapId: null, encounterId: null, handoutIds: [], entryIds: [], ...extra });

function campaign(): HostCampaign {
  let c = createCampaign({ id: "c", name: "The Sunken Bell", room: "r", key: "k" });
  for (const id of ["docks", "vault"]) c = addMap(c, { id, name: id, width: 500, height: 500, grid: { size: 100, offsetX: 0, offsetY: 0 }, revealed: [], tokens: [] });
  c = saveHandout(c, { id: "h1", title: "Letter", body: "Meet me.", imageId: null });
  c = saveScene(c, scene("s1", "Arrival at the docks", { mapId: "docks", handoutIds: ["h1", "h1"], notes: "Mara waits by the boat." }));
  c = saveScene(c, scene("s2", "The cult's ambush"));
  c = saveScene(c, scene("s3", "Into the vault", { mapId: "vault" }));
  return c;
}

describe("scenes", () => {
  it("keep their order, move, and clean their fields", () => {
    let c = campaign();
    expect(c.scenes!.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
    expect(c.scenes![0]!.handoutIds).toEqual(["h1"]);
    c = moveScene(c, "s3", -1);
    expect(c.scenes!.map((s) => s.id)).toEqual(["s1", "s3", "s2"]);
    expect(moveScene(c, "s1", -1)).toBe(c);
    c = saveScene(c, scene("s3", "   "));
    expect(c.scenes![1]).toMatchObject({ id: "s3", title: "Scene" });
  });

  it("play in order: beginning one shows its map and marks the last one done", () => {
    let c = campaign();
    expect(nextScene(c)!.id).toBe("s1");
    c = beginScene(c, "s1");
    expect(currentScene(c)!.id).toBe("s1");
    expect(c.activeMapId).toBe("docks");
    expect(nextScene(c)!.id).toBe("s2");
    c = beginScene(c, "s2");
    // No map on this scene: the party keeps seeing the docks.
    expect(c.activeMapId).toBe("docks");
    expect(c.scenes!.find((s) => s.id === "s1")!.done).toBe(true);
    c = removeMap(c, "vault");
    c = beginScene(c, "s3");
    expect(c.activeMapId).toBe("docks");
    c = setSceneDone(c, "s3", true);
    expect(currentScene(c)).toBeNull();
    expect(nextScene(c)).toBeNull();
    // Going back to a played scene plays it again.
    c = beginScene(c, "s1");
    expect(c.scenes!.find((s) => s.id === "s1")!.done).toBe(false);
    expect(removeScene(c, "s1").currentSceneId).toBeNull();
  });

  it("stay with the DM", () => {
    const c = beginScene(campaign(), "s2");
    const wire = JSON.stringify([playerView(c, new Set(), content), displayView(c, new Set(), content)]);
    expect(wire).not.toContain("ambush");
    expect(wire).not.toContain("Mara waits");
  });

  it("mark the session log, but stay out of the recap", () => {
    let c = startSession(campaign(), "x", "2026-11-27T19:00:00.000Z");
    c = logChanges(c, beginScene(c, "s2"), "2026-11-27T19:05:00.000Z");
    expect(runningSession(c)!.events.at(-1)).toMatchObject({ kind: "scene", text: "Scene: The cult's ambush." });
  });

  it("survive a backup, dropping links to things that aren't in it", () => {
    let c = beginScene(campaign(), "s1");
    const raw = JSON.parse(JSON.stringify(exportCampaign(c)));
    delete raw.checksum; // edited below, like a hand-made file: no checksum to match
    raw.campaign.scenes.push({ id: "s4", title: "Lost", mapId: "gone", encounterId: "gone", handoutIds: ["h1", "gone"], entryIds: ["gone"] }, { id: "s4", title: "Twin" }, { title: "No id" });
    c = importCampaign(raw, content, { room: "r2", key: "k2" }).campaign;
    expect(c.scenes!.map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4"]);
    expect(c.scenes![3]).toMatchObject({ mapId: null, encounterId: null, handoutIds: ["h1"], entryIds: [] });
    expect(c.currentSceneId).toBe("s1");
  });
});

/** Two adventures of two scenes each, and one scene in none: s1 s2 | s3 s4 | loose. */
function adventures(): HostCampaign {
  let c = campaign();
  c = saveScene(c, scene("s4", "The bell rings"));
  c = saveScene(c, scene("loose", "A side quest"));
  c = saveAdventure(c, { id: "a1", title: "  The Drowned Choir  ", summary: "Find the bell before the cult does." });
  c = saveAdventure(c, { id: "a2", title: "", summary: "" });
  c = setSceneAdventure(c, "s1", "a1");
  c = setSceneAdventure(c, "s2", "a1");
  c = saveScene(c, { ...scene("s3", "Into the vault", { mapId: "vault" }), adventureId: "a2" });
  c = setSceneAdventure(c, "s4", "a2");
  return c;
}
const order = (c: HostCampaign) => c.scenes!.map((s) => `${s.adventureId ?? "-"}:${s.id}`);

describe("adventures", () => {
  it("group scenes in order, and the plan is kept in that order", () => {
    let c = adventures();
    expect(c.adventures!.map((a) => a.title)).toEqual(["The Drowned Choir", "Adventure"]);
    expect(order(c)).toEqual(["a1:s1", "a1:s2", "a2:s3", "a2:s4", "-:loose"]);
    // Editing a scene without saying where it goes keeps it in its adventure.
    c = saveScene(c, scene("s2", "The cult's ambush, at night"));
    expect(order(c)).toEqual(["a1:s1", "a1:s2", "a2:s3", "a2:s4", "-:loose"]);
    // A new scene with an adventure goes to the end of that adventure, not the end of the plan.
    c = saveScene(c, { ...scene("s5", "Back to shore"), adventureId: "a1" });
    expect(order(c)).toEqual(["a1:s1", "a1:s2", "a1:s5", "a2:s3", "a2:s4", "-:loose"]);
    // Moving a scene stays inside its adventure.
    expect(moveScene(c, "s3", -1)).toBe(c);
    expect(moveScene(c, "s5", 1)).toBe(c);
    c = moveScene(c, "s4", -1);
    expect(adventureScenes(c, "a2").map((s) => s.id)).toEqual(["s4", "s3"]);
    // Adventures move with their scenes.
    c = moveAdventure(c, "a2", -1);
    expect(order(c)).toEqual(["a2:s4", "a2:s3", "a1:s1", "a1:s2", "a1:s5", "-:loose"]);
    expect(moveAdventure(c, "a2", -1)).toBe(c);
    // Moving a scene into another adventure puts it at the end there; out of every adventure, after the loose ones.
    c = setSceneAdventure(c, "s4", "a1");
    expect(order(c)).toEqual(["a2:s3", "a1:s1", "a1:s2", "a1:s5", "a1:s4", "-:loose"]);
    c = setSceneAdventure(c, "s1", null);
    expect(order(c)).toEqual(["a2:s3", "a1:s2", "a1:s5", "a1:s4", "-:loose", "-:s1"]);
    expect(setSceneAdventure(c, "s1", "gone")).toBe(c);
  });

  it("can be renamed and removed, keeping their scenes", () => {
    let c = adventures();
    c = saveAdventure(c, { id: "a1", title: "The Bell Below", summary: "x".repeat(5000) });
    expect(c.adventures![0]).toMatchObject({ id: "a1", title: "The Bell Below" });
    expect(c.adventures![0]!.summary).toHaveLength(1000);
    c = beginScene(c, "s1");
    c = removeAdventure(c, "a1");
    expect(c.adventures!.map((a) => a.id)).toEqual(["a2"]);
    expect(order(c)).toEqual(["a2:s3", "a2:s4", "-:loose", "-:s1", "-:s2"]);
    expect(currentScene(c)!.id).toBe("s1");
    expect(currentAdventure(c)).toBeNull();
    expect(removeAdventure(c, "a1")).toBe(c);
  });

  it("play one at a time: next stays in the adventure, and says when it is finished", () => {
    let c = adventures();
    expect(finishedAdventure(c)).toBeNull();
    expect(nextScene(c)!.id).toBe("s1");
    c = beginScene(c, "s1");
    expect(currentAdventure(c)!.title).toBe("The Drowned Choir");
    expect(nextScene(c)!.id).toBe("s2");
    c = beginScene(c, "s2");
    // The last scene of the adventure: no next scene, even though the next adventure has some.
    expect(nextScene(c)).toBeNull();
    expect(finishedAdventure(c)).toBeNull();
    c = setSceneDone(c, "s2", true);
    expect(currentAdventure(c)).toBeNull();
    expect(finishedAdventure(c)!.id).toBe("a1");
    // The next adventure's first scene is offered.
    expect(nextScene(c)!.id).toBe("s3");
    c = beginScene(c, "s3");
    expect(currentAdventure(c)!.id).toBe("a2");
    expect(nextScene(c)!.id).toBe("s4");
    c = setSceneDone(beginScene(c, "s4"), "s4", true);
    // Then the scenes in no adventure, which play among themselves.
    expect(finishedAdventure(c)!.id).toBe("a2");
    expect(nextScene(c)!.id).toBe("loose");
    c = beginScene(c, "loose");
    expect(currentAdventure(c)).toBeNull();
    expect(nextScene(c)).toBeNull();
    c = setSceneDone(c, "loose", true);
    expect(nextScene(c)).toBeNull();
    expect(finishedAdventure(c)!.id).toBe("a2");
  });

  it("leave campaigns without adventures playing as before", () => {
    let c = beginScene(campaign(), "s2");
    expect(nextScene(c)!.id).toBe("s1");
    expect(currentAdventure(c)).toBeNull();
    expect(c.adventures).toBeUndefined();
    expect(finishedAdventure(setSceneDone(c, "s2", true))).toBeNull();
  });

  it("stay with the DM", () => {
    const c = beginScene(adventures(), "s3");
    const wire = JSON.stringify([playerView(c, new Set(), content), displayView(c, new Set(), content)]);
    expect(wire).not.toContain("Drowned Choir");
    expect(wire).not.toContain("before the cult");
    expect(wire).not.toContain("a1");
  });

  it("survive a backup in order, dropping what they can't link to", () => {
    let c = beginScene(adventures(), "s3");
    c = moveAdventure(c, "a2", -1);
    const raw = JSON.parse(JSON.stringify(exportCampaign(c)));
    delete raw.checksum; // edited below, like a hand-made file: no checksum to match
    raw.campaign.adventures.push({ id: "a1", title: "Twin" }, { title: "No id" }, { id: "a3", title: 7 }, "nonsense", { id: "a4", title: "Empty", summary: 3 });
    raw.campaign.scenes.push({ id: "s6", title: "Lost", adventureId: "gone" }, { id: "s7", title: "Late", adventureId: "a2" });
    c = importCampaign(raw, content, { room: "r2", key: "k2" }).campaign;
    expect(c.adventures).toEqual([
      { id: "a2", title: "Adventure", summary: "" },
      { id: "a1", title: "The Drowned Choir", summary: "Find the bell before the cult does." },
      { id: "a4", title: "Empty", summary: "" },
    ]);
    expect(order(c)).toEqual(["a2:s3", "a2:s4", "a2:s7", "a1:s1", "a1:s2", "-:loose", "-:s6"]);
    expect(currentAdventure(c)!.id).toBe("a2");
    // A backup from before adventures has none.
    const old = JSON.parse(JSON.stringify(exportCampaign(campaign())));
    delete old.checksum;
    delete old.campaign.adventures;
    expect(importCampaign(old, content, { room: "r3", key: "k3" }).campaign.adventures).toEqual([]);
  });
});

describe("adventures in the session log", async () => {
  const { saveAdventure: addAdventure, saveScene: save, beginScene: begin, logChanges: log, runningSession: running, startSession: start, createCampaign: create } = await import("./index.js");
  it("mark where an adventure begins, once", () => {
    let c = create({ id: "c", name: "Bell", room: "r", key: "k" });
    c = addAdventure(c, { id: "a1", title: "The drowned choir", summary: "" });
    c = save(c, { id: "s1", title: "Arrival", notes: "", mapId: null, encounterId: null, handoutIds: [], entryIds: [], adventureId: "a1" });
    c = save(c, { id: "s2", title: "The choir loft", notes: "", mapId: null, encounterId: null, handoutIds: [], entryIds: [], adventureId: "a1" });
    c = start(c, "x", "2026-11-28T19:00:00.000Z");
    c = log(c, begin(c, "s1"), "2026-11-28T19:01:00.000Z");
    c = log(c, begin(c, "s2"), "2026-11-28T19:02:00.000Z");
    expect(running(c)!.events.map((e) => e.text).slice(1)).toEqual(["Adventure: The drowned choir.", "Scene: Arrival.", "Scene: The choir loft."]);
  });
});
