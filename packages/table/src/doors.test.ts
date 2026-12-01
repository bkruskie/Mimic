import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  addMap,
  createCampaign,
  cycleDoor,
  dmChat,
  exportCampaign,
  fireEvent,
  handlePlayerMessage,
  importCampaign,
  playerView,
  publicChat,
  saveScene,
  saveToken,
  setActiveMap,
  setDoorLock,
  type HostCampaign,
  type MapScene,
} from "./index.js";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";

const v = PROTOCOL_VERSION;
let n = 0;
const newId = () => `d${++n}`;
// A 5 by 3 map, all revealed, with a door at (2, 1): index 7.
const vault = (): MapScene => ({ id: "vault", name: "Vault", width: 500, height: 300, grid: { size: 100, offsetX: 0, offsetY: 0 }, revealed: Array.from({ length: 15 }, (_, i) => i), tokens: [], doors: [{ index: 7, open: false }] });
function table(): HostCampaign {
  let c = createCampaign({ id: "c", name: "C", room: "r", key: "k" });
  c = handlePlayerMessage(c, "alice", { t: "hello", v, invite: "k", playerName: "Alice" }, content, newId).campaign;
  c = setActiveMap(addMap(c, vault()), "vault");
  c = saveToken(c, "vault", { id: "w", name: "Wren", x: 1, y: 1, memberId: "alice", hidden: false, color: "#7FA66B" });
  return setDoorLock(c, "vault", 2, 1, true);
}
const tryDoor = (c: HostCampaign) => handlePlayerMessage(c, "alice", { t: "door", v, commandId: newId(), x: 2, y: 1 }, content, newId);
const door = (c: HostCampaign) => c.maps![0]!.doors![0]!;

describe("locked doors", () => {
  it("stay shut when a player tries them, and the chat tells the player and the DM's side", () => {
    const r = tryDoor(table());
    expect(door(r.campaign)).toEqual({ index: 7, open: false, locked: true });
    expect(publicChat(r.campaign, "alice").at(-1)).toMatchObject({ text: "Alice tries the door: it's locked.", desc: true });
    expect(dmChat(r.campaign, { kind: "dm" }).at(-1)!.text).toMatch(/locked/);
  });
  it("open for the DM, which unlocks them; unlocked, a player opens them", () => {
    const opened = cycleDoor(table(), "vault", 2, 1);
    expect(door(opened)).toEqual({ index: 7, open: true });
    const unlocked = setDoorLock(table(), "vault", 2, 1, false);
    expect(door(tryDoor(unlocked).campaign).open).toBe(true);
  });
  it("look like any closed door to players, and keep their lock in a backup", () => {
    const c = table();
    expect(JSON.stringify(playerView(c, new Set(["alice"]), content, "alice"))).not.toContain("locked");
    const back = importCampaign(JSON.parse(JSON.stringify(exportCampaign(c))), content, { room: "r", key: "k" }).campaign;
    expect(back.maps![0]!.doors).toEqual([{ index: 7, open: false, locked: true }]);
  });
  it("can be unlocked and opened by a scene event", () => {
    let c = table();
    c = saveScene(c, { id: "s", title: "S", notes: "", mapId: "vault", encounterId: null, handoutIds: [], entryIds: [], events: [{ id: "e", title: "Click", do: { kind: "door", mapId: "vault", index: 7, to: "unlock" }, when: { kind: "tap" } }, { id: "f", title: "Swing", do: { kind: "door", mapId: "vault", index: 7, to: "open" }, when: { kind: "after", eventId: "e", seconds: 0 } }] });
    const r = fireEvent(c, "s", "e", { runFight: (x) => x, newId });
    expect(door(r.campaign)).toEqual({ index: 7, open: true });
  });
});
