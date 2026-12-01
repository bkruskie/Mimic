import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  addMap,
  beginScene,
  createCampaign,
  eventsEntered,
  exportCampaign,
  fireEvent,
  handlePlayerMessage,
  importCampaign,
  playerView,
  publicChat,
  readEvents,
  resetEvents,
  saveHandout,
  saveScene,
  saveToken,
  setActiveMap,
  startEvents,
  type HostCampaign,
  type MapScene,
  type SceneEvent,
} from "./index.js";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";

const v = PROTOCOL_VERSION;
let n = 0;
const newId = () => `e${++n}`;
const ctx = { runFight: (c: HostCampaign) => ({ ...c, combat: { round: 1 } as HostCampaign["combat"] }), newId };
const docks = (): MapScene => ({ id: "docks", name: "Docks", width: 1000, height: 1000, grid: { size: 100, offsetX: 0, offsetY: 0 }, revealed: [], tokens: [{ id: "crab", name: "Crab", x: 5, y: 5, memberId: null, hidden: true, color: "#D9476B" }] });
const events: SceneEvent[] = [
  { id: "bell", title: "The bell tolls", do: { kind: "narrate", text: "A bell tolls three times." }, when: { kind: "start" } },
  { id: "letter", title: "The letter", do: { kind: "handout", handoutId: "h1" }, when: { kind: "after", eventId: "bell", seconds: 0 } },
  { id: "late", title: "Later", do: { kind: "sound", soundId: "rain" }, when: { kind: "after", eventId: "bell", seconds: 30 } },
  { id: "crab", title: "Crab ambush", do: { kind: "token", mapId: "docks", tokenId: "crab" }, when: { kind: "enter", mapId: "docks", x: 5, y: 5, reach: 1 }, check: { what: "Wisdom (Perception)", dc: 13 } },
];
function table(): HostCampaign {
  let c = createCampaign({ id: "c", name: "C", room: "r", key: "k" });
  c = handlePlayerMessage(c, "alice", { t: "hello", v, invite: "k", playerName: "Alice" }, content, newId).campaign;
  c = addMap(c, docks());
  c = setActiveMap(c, "docks");
  c = { ...c, ...saveHandout(c, { id: "h1", title: "A letter", body: "Meet me", imageId: null }) } as HostCampaign;
  c = saveScene(c, { id: "s1", title: "Arrival", notes: "", mapId: "docks", encounterId: null, handoutIds: [], entryIds: [], events });
  return beginScene(c, "s1");
}

describe("scene events", () => {
  it("are kept with the scene, tidied, and go into backups", () => {
    const c = table();
    expect(c.scenes![0]!.events).toHaveLength(4);
    expect(readEvents([{ id: "x", title: "X", do: { kind: "narrate", text: "hi" }, when: { kind: "after", eventId: "x", seconds: 0 } }])[0]!.when).toEqual({ kind: "tap" });
    expect(readEvents([{ id: "x", do: { kind: "dance" }, when: { kind: "tap" } }])).toEqual([]);
    const back = importCampaign(JSON.parse(JSON.stringify(exportCampaign(c))), content, { room: "r", key: "k" }).campaign;
    expect(back.scenes![0]!.events!.map((e) => e.id)).toEqual(["bell", "letter", "late", "crab"]);
  });
  it("a scene's form without events keeps them", () => {
    const c = saveScene(table(), { id: "s1", title: "Arrival, renamed", notes: "", mapId: "docks", encounterId: null, handoutIds: [], entryIds: [] });
    expect(c.scenes![0]!.events).toHaveLength(4);
  });
  it("go off in a chain: narration to the chat, the handout at once, the sound as a timer", () => {
    const c = table();
    expect(startEvents(c.scenes![0]!).map((e) => e.id)).toEqual(["bell"]);
    const r = fireEvent(c, "s1", "bell", ctx);
    expect(r.effects.fired.map((e) => e.id)).toEqual(["bell", "letter"]);
    expect(r.effects.later).toEqual([{ sceneId: "s1", eventId: "late", seconds: 30 }]);
    expect(publicChat(r.campaign, "alice").at(-1)).toMatchObject({ text: "A bell tolls three times.", desc: true });
    expect(r.campaign.handouts![0]!.revealed).toBe(true);
    // Each happens once.
    expect(fireEvent(r.campaign, "s1", "bell", ctx).effects.fired).toEqual([]);
    const later = fireEvent(r.campaign, "s1", "late", ctx);
    expect(later.effects.sounds).toEqual(["rain"]);
  });
  it("a party token reaching a spot sets one off; a secret asks the DM first", () => {
    let c = table();
    expect(eventsEntered(c)).toEqual([]);
    c = saveToken(c, "docks", { id: "w", name: "Wren", x: 3, y: 3, memberId: "alice", hidden: false, color: "#7FA66B" });
    expect(eventsEntered(c)).toEqual([]);
    c = saveToken(c, "docks", { id: "w", name: "Wren", x: 4, y: 6, memberId: "alice", hidden: false, color: "#7FA66B" });
    expect(eventsEntered(c).map((e) => e.id)).toEqual(["crab"]);
    const asked = fireEvent(c, "s1", "crab", ctx);
    expect(asked.effects.asking.map((e) => e.id)).toEqual(["crab"]);
    expect(asked.campaign.maps![0]!.tokens.find((t) => t.id === "crab")!.hidden).toBe(true);
    expect(eventsEntered(asked.campaign)).toEqual([]);
    const found = fireEvent(asked.campaign, "s1", "crab", { ...ctx, found: true });
    expect(found.campaign.maps![0]!.tokens.find((t) => t.id === "crab")!.hidden).toBe(false);
    const missed = fireEvent(asked.campaign, "s1", "crab", { ...ctx, found: false });
    expect(missed.campaign.scenes![0]!.events!.find((e) => e.id === "crab")!.state).toBe("missed");
    expect(resetEvents(missed.campaign, "s1").scenes![0]!.events!.every((e) => !e.state)).toBe(true);
  });
  it("never reach players", () => {
    const c = table();
    expect(JSON.stringify(playerView(c, new Set(["alice"]), content, "alice"))).not.toContain("Crab ambush");
  });
});
