import { describe, expect, it } from "vitest";
import {
  PLAYER_TEMPLATE_LIMIT,
  PROTOCOL_VERSION,
  TEMPLATE_LIMIT,
  addMap,
  campaignChecksum,
  cellAt,
  clearTemplates,
  columns,
  coveredCells,
  createCampaign,
  describeTemplate,
  displayView,
  exportCampaign,
  handleCoDmMessage,
  handlePlayerMessage,
  importCampaign,
  insideTemplate,
  inviteCoDm,
  liveTemplates,
  parsePlayerMessage,
  parseTemplatePlacement,
  placeTemplate,
  playerView,
  publicTemplates,
  removeMap,
  removeMember,
  removeTemplate,
  revokeCoDm,
  setActiveMap,
  setDmName,
  snapOrigin,
  tokensInTemplate,
  type GridKind,
  type HostCampaign,
  type MapScene,
  type TemplatePlacement,
} from "./index.js";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";

const v = PROTOCOL_VERSION;
let n = 0;
const newId = () => `t${++n}`;

/** A 10 by 10 map of 100-pixel cells. */
const grid = (kind: GridKind) => ({ width: 1000, height: 1000, grid: { size: 100, offsetX: 0, offsetY: 0, kind } });
const square = grid("square");
const at = (cells: number[], cols = 10) => cells.map((i) => `${i % cols},${Math.floor(i / cols)}`).sort();
const xy = (...pts: [number, number][]) => pts.map(([x, y]) => `${x},${y}`).sort();
const place = (shape: TemplatePlacement["shape"], size: number, origin: [number, number], toward: [number, number] = origin, width?: number): TemplatePlacement => ({
  shape,
  size,
  ...(width ? { width } : {}),
  origin: { x: origin[0], y: origin[1] },
  toward: { x: toward[0], y: toward[1] },
});

describe("squares an area covers on a square grid", () => {
  it("Sphere and Cylinder from a grid corner: the squares whose centres are within the radius", () => {
    expect(at(coveredCells(square, place("sphere", 5, [500, 500])))).toEqual(xy([4, 4], [5, 4], [4, 5], [5, 5]));
    expect(coveredCells(square, place("sphere", 10, [500, 500]))).toHaveLength(12);
    expect(coveredCells(square, place("sphere", 20, [500, 500]))).toHaveLength(52);
    // The origin is included, and a Cylinder covers the same ground as a Sphere of its radius.
    expect(coveredCells(square, place("cylinder", 10, [500, 500]))).toEqual(coveredCells(square, place("sphere", 10, [500, 500])));
    // Clipped to the map at its corner.
    expect(at(coveredCells(square, place("sphere", 10, [0, 0])))).toEqual(xy([0, 0], [1, 0], [0, 1]));
  });

  it("Cube: square to the map, from the middle of its near face or its near corner", () => {
    // 10 feet to the right from a corner: 2 by 2 squares.
    expect(at(coveredCells(square, place("cube", 10, [300, 300], [500, 300])))).toEqual(xy([3, 2], [4, 2], [3, 3], [4, 3]));
    // Dragged diagonally: the origin is the cube's corner.
    expect(at(coveredCells(square, place("cube", 10, [300, 300], [500, 500])))).toEqual(xy([3, 3], [4, 3], [3, 4], [4, 4]));
    expect(at(coveredCells(square, place("cube", 10, [300, 300], [100, 100])))).toEqual(xy([1, 1], [2, 1], [1, 2], [2, 2]));
    // 15 feet from the middle of a square's edge: 3 by 3, though the cube's edges cross square centres.
    expect(at(coveredCells(square, place("cube", 15, [300, 250], [600, 250])))).toEqual(xy([3, 1], [4, 1], [5, 1], [3, 2], [4, 2], [5, 2], [3, 3], [4, 3], [5, 3]));
    // Pointing left covers as many.
    expect(coveredCells(square, place("cube", 15, [600, 250], [300, 250]))).toHaveLength(9);
    // A drag only slightly off straight still counts as straight.
    expect(coveredCells(square, place("cube", 10, [300, 300], [500, 330]))).toEqual(coveredCells(square, place("cube", 10, [300, 300], [500, 300])));
  });

  it("Line: its length along the way it points, its width across", () => {
    // 30 by 5 feet from a square's edge: one row of 6.
    expect(at(coveredCells(square, place("line", 30, [300, 250], [900, 250], 5)))).toEqual(xy([3, 2], [4, 2], [5, 2], [6, 2], [7, 2], [8, 2]));
    // Along a grid line, a 5-foot line still covers one row, not two.
    expect(coveredCells(square, place("line", 30, [300, 300], [900, 300], 5))).toHaveLength(6);
    // 10 feet wide along a grid line: two rows.
    expect(coveredCells(square, place("line", 30, [300, 300], [900, 300], 10))).toHaveLength(12);
    // Diagonally, the squares its middle runs through.
    expect(at(coveredCells(square, place("line", 15, [300, 300], [600, 600], 5)))).toEqual(xy([3, 3], [4, 4]));
  });

  it("Cone: as wide as it is far from its origin, which it doesn't include", () => {
    // 15 feet to the right from the middle of a square's edge.
    expect(at(coveredCells(square, place("cone", 15, [300, 250], [600, 250])))).toEqual(xy([3, 2], [4, 2], [5, 2], [5, 1], [5, 3]));
    // Diagonally from a corner: 1, 2, 3 squares, alike on both sides.
    expect(at(coveredCells(square, place("cone", 15, [300, 300], [600, 600])))).toEqual(xy([3, 3], [4, 3], [3, 4], [4, 4], [5, 4], [4, 5]));
    // Pointing the other way mirrors it.
    expect(coveredCells(square, place("cone", 15, [300, 300], [0, 0]))).toHaveLength(6);
  });

  it("Emanation: squares counted out from the creature's square, which isn't included", () => {
    const e = coveredCells(square, place("emanation", 10, [450, 450]));
    expect(e).toHaveLength(24); // 5 by 5, less the creature's own square
    expect(e).not.toContain(4 * 10 + 4);
    expect(e).toContain(2 * 10 + 2); // a diagonal counts one square per step
  });
});

describe("cells an area covers on hexes", () => {
  for (const kind of ["hex-rows", "hex-columns"] as const) {
    const hex = grid(kind);
    it(`${kind}: an Emanation counts hexes out from the creature's hex`, () => {
      const centre = snapOrigin(hex, "emanation", { x: 450, y: 450 });
      expect(coveredCells(hex, place("emanation", 5, [centre.x, centre.y]))).toHaveLength(6);
      expect(coveredCells(hex, place("emanation", 10, [centre.x, centre.y]))).toHaveLength(18);
    });

    it(`${kind}: a Sphere covers the hexes whose centres are within its radius; a Cone leaves out its origin`, () => {
      const centre = snapOrigin(hex, "sphere", { x: 450, y: 450 });
      // 5 feet from a hex's centre reaches the centres of its six neighbours.
      expect(coveredCells(hex, place("sphere", 5, [centre.x, centre.y]))).toHaveLength(7);
      expect(coveredCells(hex, place("sphere", 10, [centre.x, centre.y]))).toHaveLength(19);
      const cone = coveredCells(hex, place("cone", 15, [centre.x, centre.y], [centre.x + 400, centre.y]));
      const own = cellAt(hex, centre.x, centre.y);
      expect(cone).not.toContain(own.y * columns(hex) + own.x);
      expect(cone.length).toBeGreaterThanOrEqual(3);
      // A hex next to the origin, straight ahead, is covered.
      const ahead = cellAt(hex, centre.x + 100, centre.y);
      if (kind === "hex-rows") expect(cone).toContain(ahead.y * columns(hex) + ahead.x);
    });
  }
});

describe("areas on a map with no grid", () => {
  const free = grid("none");
  it("cover no cells: the shape is the area", () => {
    expect(coveredCells(free, place("sphere", 20, [500, 500]))).toEqual([]);
    expect(insideTemplate(free, place("sphere", 20, [500, 500]), { x: 500, y: 890 })).toBe(true);
    expect(insideTemplate(free, place("sphere", 20, [500, 500]), { x: 500, y: 910 })).toBe(false);
    expect(insideTemplate(free, place("cone", 15, [0, 500], [300, 500]), { x: 250, y: 600 })).toBe(true);
    expect(insideTemplate(free, place("cone", 15, [0, 500], [300, 500]), { x: 150, y: 600 })).toBe(false);
    // An Emanation leaves out the creature at its centre.
    expect(insideTemplate(free, place("emanation", 10, [500, 500]), { x: 500, y: 500 })).toBe(false);
    expect(insideTemplate(free, place("emanation", 10, [500, 500]), { x: 500, y: 700 })).toBe(true);
  });

  it("list the tokens whose centres are inside", () => {
    const tokens = [
      { name: "Goblin 1", x: 4.5, y: 4.2 },
      { name: "Goblin 2", x: 9, y: 9 },
    ];
    expect(tokensInTemplate(free, place("sphere", 10, [500, 500]), tokens).map((t) => t.name)).toEqual(["Goblin 1"]);
  });
});

describe("snapping a template's origin", () => {
  it("goes to a corner or the middle of an edge on squares, a square's centre for an Emanation", () => {
    expect(snapOrigin(square, "sphere", { x: 330, y: 260 })).toEqual({ x: 300, y: 250 });
    expect(snapOrigin(square, "cone", { x: 290, y: 310 })).toEqual({ x: 300, y: 300 });
    expect(snapOrigin(square, "emanation", { x: 330, y: 260 })).toEqual({ x: 350, y: 250 });
  });
  it("goes to a hex's centre on hexes, and nowhere with no grid", () => {
    const hex = grid("hex-rows");
    const c = snapOrigin(hex, "cone", { x: 333, y: 333 });
    expect(snapOrigin(hex, "sphere", c)).toEqual(c);
    expect(snapOrigin(grid("none"), "cone", { x: 333.33, y: 12.04 })).toEqual({ x: 333.3, y: 12 });
  });
});

describe("tokens under an area on a grid", () => {
  it("are those standing on covered squares", () => {
    const tokens = [
      { name: "Goblin 1", x: 4, y: 4 },
      { name: "Goblin 2", x: 5, y: 5 },
      { name: "Ogre", x: 8, y: 8 },
    ];
    expect(tokensInTemplate(square, place("sphere", 10, [500, 500]), tokens).map((t) => t.name)).toEqual(["Goblin 1", "Goblin 2"]);
  });
});

describe("what a template may be", () => {
  const ok = { shape: "cone", size: 15, origin: { x: 10, y: 10 }, toward: { x: 100, y: 10 } };
  it("accepts the six shapes, in steps of 5 feet from 5 to 300", () => {
    for (const shape of ["cone", "cube", "cylinder", "emanation", "line", "sphere"]) expect(parseTemplatePlacement({ ...ok, shape })).not.toBeNull();
    expect(parseTemplatePlacement({ ...ok, size: 300 })).not.toBeNull();
    for (const size of [0, 3, 7, 305, -5, 15.5, "15", NaN]) expect(parseTemplatePlacement({ ...ok, size })).toBeNull();
    expect(parseTemplatePlacement({ ...ok, shape: "pyramid" })).toBeNull();
  });
  it("gives a width to Lines only, and Lines a width of 5 feet unless told", () => {
    expect(parseTemplatePlacement({ ...ok, width: 10 })).toBeNull();
    expect(parseTemplatePlacement({ ...ok, shape: "line" })!.width).toBe(5);
    expect(parseTemplatePlacement({ ...ok, shape: "line", width: 10 })!.width).toBe(10);
    expect(parseTemplatePlacement({ ...ok, shape: "line", width: 65 })).toBeNull();
    expect(parseTemplatePlacement({ ...ok, shape: "line", width: 3 })).toBeNull();
  });
  it("needs two points, and points round shapes at their origin", () => {
    expect(parseTemplatePlacement({ ...ok, origin: { x: Infinity, y: 0 } })).toBeNull();
    expect(parseTemplatePlacement({ ...ok, toward: null })).toBeNull();
    expect(parseTemplatePlacement({ ...ok, shape: "sphere" })!.toward).toEqual({ x: 10, y: 10 });
  });
  it("is described in plain words", () => {
    expect(describeTemplate({ shape: "cone", size: 15 })).toBe("15 ft cone");
    expect(describeTemplate({ shape: "sphere", size: 20 })).toBe("20 ft radius sphere");
    expect(describeTemplate({ shape: "line", size: 60, width: 5 })).toBe("60 ft line, 5 ft wide");
  });
});

// ---------- the host ----------

const docks = (): MapScene => ({ id: "docks", name: "The docks", width: 1000, height: 500, grid: { size: 100, offsetX: 0, offsetY: 0 }, revealed: [0, 1, 2], tokens: [] });
function table(): HostCampaign {
  let c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "r", key: "k" });
  for (const [id, name] of [["alice", "Alice"], ["bob", "Bob"]]) c = handlePlayerMessage(c, id!, { t: "hello", v, invite: "k", playerName: name! }, content, newId).campaign;
  c = setDmName(c, "Morgan");
  c = addMap(c, docks());
  c = addMap(c, { ...docks(), id: "vault", name: "The vault" });
  return setActiveMap(c, "docks");
}
const cone = { shape: "cone", size: 15, origin: { x: 100, y: 100 }, toward: { x: 400, y: 100 } };
const send = (c: HostCampaign, from: string, msg: Record<string, unknown>) => handlePlayerMessage(c, from, { v, commandId: newId(), ...msg }, content, newId);

describe("a player placing a template", () => {
  it("puts it on the map in play, labelled with who placed it, for everyone", () => {
    const r = send(table(), "alice", { t: "template", template: cone });
    expect(r.changed).toBe(true);
    expect(r.replies[0]!.msg.t).toBe("ack");
    const [t] = liveTemplates(r.campaign);
    expect(t).toMatchObject({ shape: "cone", size: 15, mapId: "docks", by: { kind: "member", id: "alice" }, byName: "Alice" });
    const bob = playerView(r.campaign, new Set(["alice", "bob"]), content, "bob").find((m) => m.t === "map");
    const mine = playerView(r.campaign, new Set(["alice", "bob"]), content, "alice").find((m) => m.t === "map");
    expect(bob).toMatchObject({ map: { templates: [{ label: "Alice", mine: false, shape: "cone" }] } });
    expect(mine).toMatchObject({ map: { templates: [{ label: "Alice", mine: true }] } });
    expect(displayView(r.campaign, new Set(), content).map!.templates).toMatchObject([{ label: "Alice", mine: false }]);
    // Who placed it goes out as a name, never as a device identity.
    expect(JSON.stringify(bob)).not.toContain('"by"');
  });

  it("is refused off the map, with no map shown, or from someone not in the game", () => {
    expect(send(table(), "alice", { t: "template", template: { ...cone, origin: { x: 1200, y: 100 } } }).changed).toBe(false);
    expect(send(table(), "alice", { t: "template", template: { ...cone, toward: { x: 100, y: -5 } } }).changed).toBe(false);
    expect(send(setActiveMap(table(), null), "alice", { t: "template", template: cone }).changed).toBe(false);
    const stranger = send(table(), "mallory", { t: "template", template: cone });
    expect(stranger).toMatchObject({ changed: false, replies: [] });
    // Malformed ones aren't even messages.
    expect(parsePlayerMessage({ t: "template", v, commandId: "c1", template: { ...cone, size: 400 } })).toBeNull();
    expect(parsePlayerMessage({ t: "template", v, commandId: "c1", template: { ...cone, dmOnly: true, shape: "wall" } })).toBeNull();
  });

  it(`allows ${PLAYER_TEMPLATE_LIMIT} at once per player`, () => {
    let c = table();
    for (let i = 0; i < PLAYER_TEMPLATE_LIMIT; i++) c = send(c, "alice", { t: "template", template: cone }).campaign;
    const fourth = send(c, "alice", { t: "template", template: cone });
    expect(fourth.changed).toBe(false);
    expect(liveTemplates(fourth.campaign)).toHaveLength(PLAYER_TEMPLATE_LIMIT);
    // Bob still has his own.
    expect(liveTemplates(send(c, "bob", { t: "template", template: cone }).campaign)).toHaveLength(PLAYER_TEMPLATE_LIMIT + 1);
    // Once Alice removes one, she may place another.
    const freed = send(c, "alice", { t: "template-remove", id: liveTemplates(c)[0]!.id }).campaign;
    expect(send(freed, "alice", { t: "template", template: cone }).changed).toBe(true);
  });

  it(`stops at ${TEMPLATE_LIMIT} on the map, everyone's together`, () => {
    let c = table();
    for (let i = 0; i < TEMPLATE_LIMIT; i++) c = placeTemplate(c, { kind: "dm" }, cone, newId)!;
    expect(placeTemplate(c, { kind: "dm" }, cone, newId)).toBeNull();
    expect(send(c, "alice", { t: "template", template: cone }).changed).toBe(false);
  });

  it("can't make one only the DM sees", () => {
    expect(placeTemplate(table(), { kind: "member", id: "alice" }, cone, newId, { dmOnly: true })).toBeNull();
    const c = send(table(), "alice", { t: "template", template: { ...cone, dmOnly: true } }).campaign;
    expect(liveTemplates(c)[0]!.dmOnly).toBeUndefined();
  });
});

describe("removing templates", () => {
  const placed = () => {
    let c = send(table(), "alice", { t: "template", template: cone }).campaign;
    c = send(c, "bob", { t: "template", template: cone }).campaign;
    return placeTemplate(c, { kind: "dm" }, cone, newId)!;
  };
  const ids = (c: HostCampaign) => liveTemplates(c).map((t) => t.byName);

  it("a player removes their own, and no one else's", () => {
    const c = placed();
    const [alices, bobs, dms] = liveTemplates(c);
    expect(send(c, "alice", { t: "template-remove", id: bobs!.id }).changed).toBe(false);
    expect(send(c, "alice", { t: "template-remove", id: dms!.id }).changed).toBe(false);
    expect(ids(send(c, "alice", { t: "template-remove", id: alices!.id }).campaign)).toEqual(["Bob", "Morgan"]);
  });

  it("the DM removes any, and clears them all", () => {
    const c = placed();
    expect(ids(removeTemplate(c, { kind: "dm" }, liveTemplates(c)[0]!.id)!)).toEqual(["Bob", "Morgan"]);
    expect(liveTemplates(clearTemplates(c))).toEqual([]);
  });

  it("they all come off when the map stops being shown, or another map is shown, or the map is deleted", () => {
    expect(liveTemplates(setActiveMap(placed(), null))).toEqual([]);
    const other = setActiveMap(placed(), "vault");
    expect(other.templates).toEqual([]);
    expect(liveTemplates(setActiveMap(other, "docks"))).toEqual([]);
    expect(removeMap(placed(), "docks").templates).toEqual([]);
    // Showing the same map again changes nothing.
    expect(liveTemplates(setActiveMap(placed(), "docks"))).toHaveLength(3);
  });

  it("a player who leaves the campaign takes theirs with them", () => {
    expect(ids(removeMember(placed(), "alice"))).toEqual(["Bob", "Morgan"]);
  });
});

describe("templates only the DM sees", () => {
  it("reach no player and not the display", () => {
    const c = placeTemplate(table(), { kind: "dm" }, cone, () => "dm-secret-template", { dmOnly: true })!;
    expect(liveTemplates(c)[0]!.dmOnly).toBe(true);
    expect(publicTemplates(c, "alice")).toEqual([]);
    expect(publicTemplates(c, null)).toEqual([]);
    expect(JSON.stringify(playerView(c, new Set(["alice"]), content, "alice"))).not.toContain("dm-secret-template");
    expect(JSON.stringify(displayView(c, new Set(["alice"]), content))).not.toContain("dm-secret-template");
  });
});

describe("co-DMs and templates", () => {
  const ctx = { content, newId, connected: new Set<string>() };
  const withSam = () => handleCoDmMessage(inviteCoDm(send(table(), "alice", { t: "template", template: cone }).campaign, "cr", "ck"), "sam", { t: "codm-hello", v, invite: "ck", name: "Sam" }, ctx).campaign;
  const cmd = (c: HostCampaign, command: unknown, from = "sam") => handleCoDmMessage(c, from, { t: "codm", v, commandId: newId(), command }, ctx);

  it("place them, also ones only the DM's side sees, and see them in their view", () => {
    let c = cmd(withSam(), { c: "template", mapId: "docks", template: { ...cone, shape: "sphere" }, dmOnly: false }).campaign;
    c = cmd(c, { c: "template", mapId: "docks", template: cone, dmOnly: true }).campaign;
    expect(liveTemplates(c).map((t) => [t.byName, t.dmOnly ?? false])).toEqual([["Alice", false], ["Sam", false], ["Sam", true]]);
    expect(publicTemplates(c, "bob").map((t) => t.label)).toEqual(["Alice", "Sam"]);
  });

  it("remove anyone's and clear them, on the map in play only", () => {
    const c = withSam();
    const alices = liveTemplates(c)[0]!.id;
    expect(cmd(c, { c: "template-remove", mapId: "vault", id: alices }).changed).toBe(false);
    expect(liveTemplates(cmd(c, { c: "template-remove", mapId: "docks", id: alices }).campaign)).toEqual([]);
    expect(liveTemplates(cmd(c, { c: "templates-clear", mapId: "docks" }).campaign)).toEqual([]);
    expect(cmd(c, { c: "templates-clear", mapId: "vault" }).changed).toBe(false);
    expect(cmd(c, { c: "template", mapId: "vault", template: cone, dmOnly: false }).changed).toBe(false);
  });

  it("send only well-formed commands, and lose them with their access", () => {
    const c = withSam();
    expect(cmd(c, { c: "template", mapId: "docks", template: { ...cone, size: 301 }, dmOnly: false }).changed).toBe(false);
    expect(cmd(c, { c: "template", mapId: "docks", template: cone }).changed).toBe(false);
    const revoked = revokeCoDm(c);
    expect(cmd(revoked, { c: "templates-clear", mapId: "docks" })).toEqual({ campaign: revoked, replies: [], changed: false });
    // A player can't send co-DM template commands on their own link.
    expect(handlePlayerMessage(c, "alice", { t: "codm", v, commandId: "x", command: { c: "templates-clear", mapId: "docks" } }, content, newId).changed).toBe(false);
  });
});

describe("templates and backups", () => {
  it("stay out of backups, and a file that carries some brings none in", () => {
    const c = send(table(), "alice", { t: "template", template: cone }).campaign;
    const file = JSON.parse(JSON.stringify(exportCampaign(c)));
    expect(file.campaign.templates).toBeUndefined();
    // Someone adds templates to a file by hand: they are ignored, not trusted.
    const forged = { ...file, campaign: { ...file.campaign, templates: liveTemplates(c) } };
    forged.checksum = campaignChecksum(forged);
    expect(importCampaign(forged, content, { room: "r2", key: "k2" }).campaign.templates).toBeUndefined();
  });
});
