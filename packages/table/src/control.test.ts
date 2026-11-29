/**
 * Creatures the DM hands to a player: a familiar, a summoned creature, a mount. That player moves it and always
 * sees it, and it scouts for the party, until the DM hides it or takes it back.
 */
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";
import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  addMap,
  copyToCampaign,
  createCampaign,
  exportCampaign,
  handlePlayerMessage,
  importCampaign,
  movePlayerToken,
  partyVision,
  publicMap,
  removeMember,
  saveToken,
  setActiveMap,
  setTokenController,
  type HostCampaign,
  type MapScene,
} from "./index.js";

const v = PROTOCOL_VERSION;
let n = 0;
const newId = () => `id${++n}`;

// 10 × 5 squares of 100 pixels. Wren stands in the west; the owl in the east, beyond Wren's sight of 2 squares.
const docks = (): MapScene => ({
  id: "docks",
  name: "The docks",
  width: 1000,
  height: 500,
  grid: { size: 100, offsetX: 0, offsetY: 0 },
  revealed: [],
  explore: { on: true, radius: 2 },
  tokens: [
    { id: "wren", name: "Wren", x: 0, y: 2, memberId: "alice", hidden: false, color: "#7FA66B" },
    { id: "owl", name: "Owl", x: 8, y: 2, memberId: null, hidden: false, color: "#C9973F" },
  ],
});

function campaign(): HostCampaign {
  let c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "r", key: "k" });
  c = handlePlayerMessage(c, "alice", { t: "hello", v, invite: "k", playerName: "Alice" }, content, newId).campaign;
  c = handlePlayerMessage(c, "bob", { t: "hello", v, invite: "k", playerName: "Bob" }, content, newId).campaign;
  return setActiveMap(addMap(c, docks()), "docks");
}
const owl = (c: HostCampaign) => c.maps![0]!.tokens.find((t) => t.id === "owl")!;
const cell = (x: number, y: number) => y * 10 + x;

describe("a creature handed to a player", () => {
  it("is moved by that player only, and by nobody once the DM takes it back", () => {
    let c = campaign();
    expect(movePlayerToken(c, "alice", "owl", 7, 2)).toBeNull();
    c = setTokenController(c, "docks", "owl", "alice");
    expect(owl(c).controller).toBe("alice");
    expect(owl(movePlayerToken(c, "alice", "owl", 7, 2)!)).toMatchObject({ x: 7, y: 2 });
    expect(movePlayerToken(c, "bob", "owl", 7, 2)).toBeNull();
    c = setTokenController(c, "docks", "owl", null);
    expect(owl(c)).not.toHaveProperty("controller");
    expect(movePlayerToken(c, "alice", "owl", 7, 2)).toBeNull();
  });

  it("can't be a player's own token, or go to someone who isn't in the campaign", () => {
    const c = campaign();
    expect(setTokenController(c, "docks", "wren", "bob")).toBe(c);
    expect(setTokenController(c, "docks", "owl", "mallory")).toBe(c);
  });

  it("scouts for the party: what it sees is revealed, and everyone sees it there", () => {
    const before = campaign();
    expect(partyVision(before.maps![0]!)).not.toContain(cell(9, 2));
    const c = setTokenController(before, "docks", "owl", "alice");
    expect(c.maps![0]!.revealed).toContain(cell(9, 2));
    expect(publicMap(c.maps![0]!, "bob").tokens.map((t) => t.id)).toContain("owl");
  });

  it("is always seen by its player, even in the fog, but not once the DM hides it", () => {
    let c = setTokenController(campaign(), "docks", "owl", "alice");
    c = { ...c, maps: c.maps!.map((m) => ({ ...m, revealed: [] })) };
    expect(publicMap(c.maps![0]!, "alice").tokens.map((t) => t.id)).toContain("owl");
    expect(publicMap(c.maps![0]!, "bob").tokens.map((t) => t.id)).not.toContain("owl");
    c = saveToken(c, "docks", { ...owl(c), hidden: true });
    expect(publicMap(c.maps![0]!, "alice").tokens.map((t) => t.id)).not.toContain("owl");
    expect(movePlayerToken(c, "alice", "owl", 7, 2)).toBeNull();
    // Hidden, it no longer scouts either.
    expect(partyVision(c.maps![0]!)).not.toContain(cell(9, 2));
  });

  it("goes back to the DM when its player is removed", () => {
    const c = removeMember(setTokenController(campaign(), "docks", "owl", "alice"), "alice");
    expect(owl(c)).not.toHaveProperty("controller");
  });

  it("keeps its player in campaign backups, but not when copied to another campaign", () => {
    const c = setTokenController(campaign(), "docks", "owl", "alice");
    const back = importCampaign(JSON.parse(JSON.stringify(exportCampaign(c))), content, { room: "r2", key: "k2" }).campaign;
    expect(owl(back).controller).toBe("alice");
    const other = copyToCampaign(c, createCampaign({ id: "other", name: "Elsewhere", room: "r3", key: "k3" }), { maps: ["docks"], entries: [], handouts: [], encounters: [], adventures: [], scenes: [], art: [], sounds: [], creatures: [] }, newId).campaign;
    expect(other.maps![0]!.tokens.find((t) => t.name === "Owl")).not.toHaveProperty("controller");
  });
});
