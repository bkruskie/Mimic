import { describe, expect, it } from "vitest";
import {
  DRAW_COLOURS,
  PING_KEEP,
  PLAYER_DRAWING_LIMIT,
  PROTOCOL_VERSION,
  addMap,
  clearDrawings,
  createCampaign,
  displayView,
  exportCampaign,
  handleCoDmMessage,
  handlePlayerMessage,
  inviteCoDm,
  liveDrawings,
  livePings,
  parseDrawing,
  parsePlayerMessage,
  ping,
  placeDrawing,
  playerView,
  publicDrawings,
  removeMember,
  setActiveMap,
  setDmName,
  type HostCampaign,
  type MapScene,
} from "./index.js";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";

const v = PROTOCOL_VERSION;
let n = 0;
const newId = () => `d${++n}`;
const docks = (): MapScene => ({ id: "docks", name: "The docks", width: 1000, height: 500, grid: { size: 100, offsetX: 0, offsetY: 0 }, revealed: [0, 1, 2], tokens: [] });
function table(): HostCampaign {
  let c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "r", key: "k" });
  for (const [id, name] of [["alice", "Alice"], ["bob", "Bob"]]) c = handlePlayerMessage(c, id!, { t: "hello", v, invite: "k", playerName: name! }, content, newId).campaign;
  c = setDmName(c, "Morgan");
  c = addMap(c, docks());
  c = addMap(c, { ...docks(), id: "vault", name: "The vault" });
  return setActiveMap(c, "docks");
}
const line = { kind: "line", points: [{ x: 10, y: 10 }, { x: 200, y: 50 }], colour: DRAW_COLOURS[0], width: 6 };
const note = { kind: "text", points: [{ x: 300, y: 300 }], colour: DRAW_COLOURS[1], width: 3, text: "  Here be  crabs " };
const send = (c: HostCampaign, from: string, msg: Record<string, unknown>) => handlePlayerMessage(c, from, { v, commandId: newId(), ...msg }, content, newId);
const mapFor = (c: HostCampaign, viewer: string) => playerView(c, new Set(["alice", "bob"]), content, viewer).find((m) => m.t === "map") as { map: { drawings: unknown[]; pings: unknown[] } };

describe("what a drawing may be", () => {
  it("is a line of two or more points or a note at one point, in the set colours and widths", () => {
    expect(parseDrawing(line)).toMatchObject({ kind: "line", width: 6 });
    expect(parseDrawing(note)).toMatchObject({ kind: "text", text: "Here be crabs" });
    expect(parseDrawing({ ...line, points: [{ x: 1, y: 1 }] })).toBeNull();
    expect(parseDrawing({ ...note, text: "   " })).toBeNull();
    expect(parseDrawing({ ...line, colour: "red" })).toBeNull();
    expect(parseDrawing({ ...line, width: 7 })).toBeNull();
    expect(parseDrawing({ ...line, points: [{ x: NaN, y: 1 }, { x: 1, y: 1 }] })).toBeNull();
    expect(parseDrawing({ ...line, points: Array.from({ length: 601 }, (_, i) => ({ x: i, y: i })) })).toBeNull();
    expect(parseDrawing({ ...note, text: "x".repeat(200) })!.text).toHaveLength(80);
  });
  it("arrives from a player as a checked message", () => {
    expect(parsePlayerMessage({ t: "draw", v, commandId: "c1", drawing: line })).toMatchObject({ t: "draw" });
    expect(parsePlayerMessage({ t: "draw", v, commandId: "c1", drawing: { ...line, colour: "#000" } })).toBeNull();
    expect(parsePlayerMessage({ t: "draw-remove", v, commandId: "c1", id: null })).toMatchObject({ id: null });
    expect(parsePlayerMessage({ t: "ping", v, commandId: "c1", x: 5, y: "6" })).toBeNull();
  });
});

describe("a player drawing on the map in play", () => {
  it("shows it to everyone, labelled by name, and only they may take it off", () => {
    const r = send(table(), "alice", { t: "draw", drawing: line });
    expect(r.changed).toBe(true);
    expect(liveDrawings(r.campaign)[0]).toMatchObject({ byName: "Alice", mapId: "docks" });
    expect(mapFor(r.campaign, "alice").map.drawings).toMatchObject([{ label: "Alice", mine: true }]);
    expect(mapFor(r.campaign, "bob").map.drawings).toMatchObject([{ label: "Alice", mine: false }]);
    expect(displayView(r.campaign, new Set(), content).map!.drawings).toHaveLength(1);
    expect(JSON.stringify(mapFor(r.campaign, "bob"))).not.toContain('"by"');
    const id = liveDrawings(r.campaign)[0]!.id;
    expect(send(r.campaign, "bob", { t: "draw-remove", id }).changed).toBe(false);
    expect(liveDrawings(send(r.campaign, "alice", { t: "draw-remove", id }).campaign)).toHaveLength(0);
  });
  it("is refused off the map, with no map shown, and past a player's limit", () => {
    expect(send(table(), "alice", { t: "draw", drawing: { ...line, points: [{ x: 1, y: 1 }, { x: 1001, y: 1 }] } }).changed).toBe(false);
    expect(send(setActiveMap(table(), null), "alice", { t: "draw", drawing: line }).changed).toBe(false);
    let c = table();
    for (let i = 0; i < PLAYER_DRAWING_LIMIT; i++) c = send(c, "alice", { t: "draw", drawing: line }).campaign;
    expect(send(c, "alice", { t: "draw", drawing: line }).changed).toBe(false);
    expect(send(c, "bob", { t: "draw", drawing: line }).changed).toBe(true);
  });
  it("clears only their own with Clear mine; the DM clears everyone's", () => {
    let c = send(table(), "alice", { t: "draw", drawing: line }).campaign;
    c = send(c, "bob", { t: "draw", drawing: note }).campaign;
    expect(liveDrawings(send(c, "alice", { t: "draw-remove", id: null }).campaign).map((d) => d.byName)).toEqual(["Bob"]);
    expect(liveDrawings(clearDrawings(c, { kind: "dm" }))).toHaveLength(0);
  });
  it("comes off when the map stops being shown, when the player leaves, and never goes into a backup", () => {
    const c = send(table(), "alice", { t: "draw", drawing: line }).campaign;
    expect(liveDrawings(setActiveMap(setActiveMap(c, "vault"), "docks"))).toHaveLength(0);
    expect(liveDrawings(removeMember(c, "alice"))).toHaveLength(0);
    expect(JSON.stringify(exportCampaign(c))).not.toContain("drawings");
  });
});

describe("the DM's own drawings", () => {
  it("stay off players' devices and the display", () => {
    const c = placeDrawing(table(), { kind: "dm" }, note, newId, { dmOnly: true })!;
    expect(liveDrawings(c)[0]).toMatchObject({ byName: "Morgan", dmOnly: true });
    expect(publicDrawings(c, "alice")).toHaveLength(0);
    expect(displayView(c, new Set(), content).map!.drawings).toHaveLength(0);
    expect(JSON.stringify(playerView(c, new Set(["alice"]), content, "alice"))).not.toContain("crabs");
  });
  it("can't be made by a player", () => {
    expect(placeDrawing(table(), { kind: "member", id: "alice" }, line, newId, { dmOnly: true })).toBeNull();
  });
});

describe("pings", () => {
  it("reach everyone with who made them, and only the latest few are kept", () => {
    let c = send(table(), "alice", { t: "ping", x: 120, y: 80 }).campaign;
    expect(mapFor(c, "bob").map.pings).toMatchObject([{ x: 120, y: 80, label: "Alice" }]);
    for (let i = 0; i < 10; i++) c = ping(c, { kind: "dm" }, { x: i, y: i }, newId)!;
    expect(livePings(c)).toHaveLength(PING_KEEP);
    expect(send(c, "alice", { t: "ping", x: 5000, y: 1 }).changed).toBe(false);
  });
  it("the DM's own pings stay with the DM", () => {
    const c = ping(table(), { kind: "dm" }, { x: 1, y: 1 }, newId, { dmOnly: true })!;
    expect(livePings(c)).toHaveLength(1);
    expect(mapFor(c, "alice").map.pings).toHaveLength(0);
  });
});

describe("a co-DM drawing", () => {
  it("draws, pings and clears on the map in play", () => {
    const c0 = inviteCoDm(table(), "cr", "ck");
    const ctx = { content, newId, connected: new Set<string>() };
    let c = handleCoDmMessage(c0, "sam", { t: "codm-hello", v, invite: "ck", name: "Sam" }, ctx).campaign;
    const cmd = (command: Record<string, unknown>) => handleCoDmMessage(c, "sam", { t: "codm", v, commandId: newId(), command }, ctx);
    c = cmd({ c: "draw", mapId: "docks", drawing: line, dmOnly: false }).campaign;
    expect(liveDrawings(c)[0]).toMatchObject({ byName: "Sam" });
    c = cmd({ c: "ping", mapId: "docks", x: 3, y: 4, dmOnly: true }).campaign;
    expect(livePings(c)[0]).toMatchObject({ dmOnly: true });
    c = cmd({ c: "draw-remove", mapId: "docks", id: null }).campaign;
    expect(liveDrawings(c)).toHaveLength(0);
    // A command for a map no longer shown is refused.
    expect(liveDrawings(cmd({ c: "draw", mapId: "vault", drawing: line, dmOnly: false }).campaign)).toHaveLength(0);
  });
});
