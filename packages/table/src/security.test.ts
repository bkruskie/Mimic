/**
 * The whole campaign at once: every kind of secret the DM can keep, set up together, then everything a player's
 * device and the table display receive is searched for it. Each secret carries the word SECRET (or a marked id),
 * so a feature that starts leaking anything fails here, even if its own tests were written before the leak.
 *
 * Mirrors the architecture's security tests: "Player requests a DM-only layer, entry block, token or roll",
 * "Asset request by guessed hash", "Guessed session code or route" and "Player moves another player's token".
 */
import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  addArt,
  addCombatant,
  addDmRoll,
  addLogNote,
  addMap,
  copyToCampaign,
  emptyPick,
  beginScene,
  createCampaign,
  displayView,
  handlePlayerMessage,
  handleCoDmMessage,
  coDmAudience,
  coDmView,
  inviteCoDm,
  revokeCoDm,
  parsePlayerMessage,
  placePin,
  playerView,
  saveEncounter,
  saveAdventure,
  saveHandout,
  saveScene,
  saveWorldEntry,
  setActiveMap,
  setDark,
  setHandoutRevealed,
  setRevealed,
  showArt,
  startCombat,
  startSession,
  toggleLight,
  type HostCampaign,
} from "./index.js";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";

const v = PROTOCOL_VERSION;
let n = 0;
const newId = () => `id${++n}`;

function everySecret(): HostCampaign {
  let c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "r", key: "k" });
  c = handlePlayerMessage(c, "alice", { t: "hello", v, invite: "k", playerName: "Alice" }, content, newId).campaign;
  c = handlePlayerMessage(c, "bob", { t: "hello", v, invite: "k", playerName: "Bob" }, content, newId).campaign;

  // A map: half revealed, with a hidden token, a creature in the fog, the DM's pin and a light.
  c = addMap(c, {
    id: "docks",
    name: "The docks",
    width: 1000,
    height: 500,
    grid: { size: 100, offsetX: 0, offsetY: 0 },
    revealed: [],
    tokens: [
      { id: "wren", name: "Wren", x: 0, y: 0, memberId: "alice", hidden: false, color: "#7FA66B" },
      { id: "bram", name: "Bram", x: 1, y: 0, memberId: "bob", hidden: false, color: "#7FA66B" },
      { id: "SECRET-assassin", name: "SECRET assassin", x: 2, y: 0, memberId: null, hidden: true, color: "#D9476B" },
      { id: "SECRET-lurker", name: "SECRET lurker in the fog", x: 9, y: 4, memberId: null, hidden: false, color: "#D9476B" },
    ],
  });
  c = setRevealed(
    c,
    "docks",
    Array.from({ length: 5 }, (_, y) => Array.from({ length: 5 }, (_, x) => ({ x, y }))).flat(),
    true,
  );
  c = placePin(c, "docks", { id: "SECRET-pin", x: 1, y: 1, label: "SECRET trapdoor", layer: "dm" });
  c = placePin(c, "docks", { id: "SECRET-fog-pin", x: 8, y: 3, label: "SECRET treasure in the fog", layer: "players" });
  c = addMap(c, { id: "SECRET-vault", name: "SECRET vault", width: 500, height: 500, grid: { size: 100, offsetX: 0, offsetY: 0 }, revealed: [], tokens: [] });
  c = setActiveMap(c, "docks");

  // Handouts, world, encounters, adventures and scenes, sessions, art, DM rolls and hidden combatants.
  c = saveHandout(c, { id: "SECRET-handout", title: "SECRET villain's plan", body: "SECRET flood the city", imageId: "SECRET-handout-image" });
  c = saveHandout(c, { id: "letter", title: "A wet letter", body: "Meet me at the bell.", imageId: null });
  c = setHandoutRevealed(c, "letter", true);
  c = saveWorldEntry(c, { id: "SECRET-entry", kind: "place", title: "SECRET drowned vault", parentId: null, revealed: false, questStatus: null, blocks: [{ id: "b", text: "SECRET", revealed: true }] });
  c = saveWorldEntry(c, {
    id: "mara",
    kind: "person",
    title: "Mara",
    parentId: "SECRET-entry",
    revealed: true,
    questStatus: null,
    blocks: [
      { id: "b1", text: "A ferrywoman.", revealed: true },
      { id: "b2", text: "SECRET she works for the cult", revealed: false },
    ],
  });
  c = saveEncounter(c, { id: "SECRET-encounter", name: "SECRET ambush", notes: "SECRET notes", mapId: "docks", groups: [] });
  c = saveAdventure(c, { id: "SECRET-adventure", title: "SECRET the drowned god wakes", summary: "SECRET the bell is a prison" });
  c = saveScene(c, { adventureId: "SECRET-adventure", id: "SECRET-scene", title: "SECRET the cult strikes", notes: "SECRET scene notes", mapId: null, encounterId: null, handoutIds: [], entryIds: [] });
  c = beginScene(c, "SECRET-scene");
  c = startSession(c, "SECRET-session", "2026-11-28T19:00:00.000Z");
  c = addLogNote(c, "SECRET log note", "2026-11-28T19:01:00.000Z");
  c = addArt(c, { id: "SECRET-art", imageId: "SECRET-art-image", caption: "SECRET art" });
  c = addDmRoll(c, { by: "DM", characterName: "", label: "SECRET ambush check", expression: "1d20", total: 17, breakdown: "17", visibility: "dm" }, newId);
  c = startCombat(c, newId);
  c = addCombatant(c, { id: "SECRET-combatant", name: "SECRET hidden in the turn order", initiative: 30, hidden: true, hp: { current: 59, max: 59 } });
  c = setDark(c, "docks", true);
  c = toggleLight(c, "docks", { id: "SECRET-light", x: 2, y: 2, radius: 3 });
  return c;
}

/** Everything a device receives, as text. */
const wire = (c: HostCampaign) => [
  JSON.stringify(playerView(c, new Set(["alice", "bob"]), content, "alice")),
  JSON.stringify(playerView(c, new Set(["alice", "bob"]), content, "bob")),
  JSON.stringify(displayView(c, new Set(["alice", "bob"]), content)),
];

describe("a whole campaign's secrets", () => {
  it("never reach a player's device or the table display", () => {
    const c = everySecret();
    const [alice, bob, display] = wire(c);
    for (const text of [alice, bob, display]) {
      expect(text).not.toContain("SECRET");
      expect(text).toContain("A wet letter"); // the view is real, not empty
    }
    // Players' journals have Mara, but not her secret or the hidden place she belongs to.
    expect(alice).toContain("A ferrywoman.");
  });

  it("stay secret while scene art is up: the art goes to the display only", () => {
    const c = showArt(everySecret(), "SECRET-art");
    const [alice, bob, display] = wire(c);
    expect(alice).not.toContain("SECRET");
    expect(bob).not.toContain("SECRET");
    // The display shows the art (that is the DM's act of showing it) but still nothing else.
    expect(display!.replaceAll("SECRET-art-image", "").replaceAll("SECRET art", "")).not.toContain("SECRET");
  });

  it("have no message a player can send to ask for them", () => {
    // Pictures and tiles are only ever pushed by the host; there is no request a guessed id could go in.
    for (const t of ["image", "tile", "map", "world", "handouts", "encounter", "scene", "session", "art", "sync"]) {
      expect(parsePlayerMessage({ t, v, commandId: "c1", id: "SECRET-handout-image" })).toBeNull();
    }
  });

  it("aren't given to someone with a guessed or old invite", () => {
    const c = everySecret();
    const r = handlePlayerMessage(c, "mallory", { t: "hello", v, invite: "guess", playerName: "Mallory" }, content, newId);
    expect(r.changed).toBe(false);
    expect(r.campaign.members.mallory).toBeUndefined();
    expect(JSON.stringify(r.replies)).not.toContain("Sunken Bell");
    // Commands from someone who never joined change nothing.
    const move = handlePlayerMessage(c, "mallory", { t: "move", v, commandId: "c9", tokenId: "wren", x: 4, y: 4 }, content, newId);
    expect(move.changed).toBe(false);
    expect(move.replies).toEqual([]);
  });

  it("include no way for one player to move another's token", () => {
    const c = everySecret();
    const r = handlePlayerMessage(c, "bob", { t: "move", v, commandId: "c1", tokenId: "wren", x: 3, y: 3 }, content, newId);
    expect(r.campaign.maps![0]!.tokens.find((t) => t.id === "wren")).toMatchObject({ x: 0, y: 0 });
    const own = handlePlayerMessage(c, "bob", { t: "move", v, commandId: "c2", tokenId: "bram", x: 2, y: 1 }, content, newId);
    expect(own.campaign.maps![0]!.tokens.find((t) => t.id === "bram")).toMatchObject({ x: 2, y: 1 });
  });
  it("stay secret after everything is copied into another campaign, even with its map up", () => {
    // The source has its secret art up on its own display: the copy still arrives with nothing shown.
    const src = showArt(everySecret(), "SECRET-art");
    let other = createCampaign({ id: "other", name: "The Salt Road", room: "r2", key: "k2" });
    other = handlePlayerMessage(other, "alice", { t: "hello", v, invite: "k2", playerName: "Alice" }, content, newId).campaign;
    other = saveHandout(other, { id: "notice", title: "A notice", body: "Road closed.", imageId: null });
    other = setHandoutRevealed(other, "notice", true);
    const all = { ...emptyPick(), maps: (src.maps ?? []).map((m) => m.id), entries: (src.world ?? []).map((e) => e.id), handouts: (src.handouts ?? []).map((h) => h.id), encounters: (src.encounters ?? []).map((e) => e.id), adventures: (src.adventures ?? []).map((a) => a.id), scenes: (src.scenes ?? []).map((s) => s.id), art: (src.art ?? []).map((a) => a.id) };
    let c = copyToCampaign(src, other, all, newId).campaign;
    const seeOther = () => [JSON.stringify(playerView(c, new Set(["alice"]), content, "alice")), JSON.stringify(displayView(c, new Set(["alice"]), content))];
    for (const text of seeOther()) {
      expect(text).not.toContain("SECRET");
      expect(text).not.toContain("A wet letter"); // shown in the source, hidden in the copy
      expect(text).not.toContain("ferrywoman");
      expect(text).toContain("A notice");
    }
    c = setActiveMap(c, c.maps!.find((m) => m.name === "The docks")!.id);
    for (const text of seeOther()) {
      expect(text).toContain("The docks");
      expect(text).not.toContain("SECRET");
    }
    // The copied art reaches the display only once the DM puts it up there, and players' devices never.
    const art = c.art!.find((a) => a.caption === "SECRET art")!;
    expect(c.shownArtId ?? null).toBeNull();
    c = showArt(c, art.id);
    const [alice, display] = seeOther();
    expect(alice).not.toContain("SECRET");
    expect(alice).not.toContain(art.imageId);
    expect(display).toContain(art.imageId);
    expect(display!.replaceAll("SECRET art", "")).not.toContain("SECRET");
  });
});

/**
 * Co-DMs (ADR 0009) get the DM audience, so the door to it is checked as hard as the secrets behind it: only the
 * co-DM key opens it, players' devices can't talk their way in, and ending access takes effect at once.
 */
describe("the co-DM door", () => {
  const withCoDm = () => {
    let c = inviteCoDm(everySecret(), "SECRET-codm-room", "SECRET-codm-key");
    c = handleCoDmMessage(c, "sam", { t: "codm-hello", v, invite: "SECRET-codm-key", name: "Sam" }, { content, newId, connected: new Set() }).campaign;
    return c;
  };
  const coDm = (c: HostCampaign, from: string, raw: unknown) => handleCoDmMessage(c, from, raw, { content, newId, connected: new Set(["alice", "bob"]) });
  const forged = [
    { c: "next-turn" },
    { c: "combatant", id: "SECRET-combatant", hidden: false },
    { c: "handout", id: "SECRET-handout", revealed: true },
    { c: "reveal", mapId: "docks", cells: [{ x: 9, y: 4 }], revealed: true },
    { c: "move", mapId: "docks", tokenId: "wren", x: 4, y: 4 },
    { c: "effect", userId: "bob", effect: { kind: "damage", amount: 10 } },
  ];

  it("ignores a player forging co-DM commands, on either link", () => {
    const c = withCoDm();
    for (const command of forged) {
      // On the players' link the message isn't even a message.
      const asPlayer = handlePlayerMessage(c, "alice", { t: "codm", v, commandId: "f1", command }, content, newId);
      expect(asPlayer).toEqual({ campaign: c, replies: [], changed: false });
      // Sent on the co-DM link by a player's device that never said hello with the co-DM key: nothing.
      const onCoDmLink = coDm(c, "alice", { t: "codm", v, commandId: "f2", command });
      expect(onCoDmLink).toEqual({ campaign: c, replies: [], changed: false });
    }
  });

  it("doesn't open for the players' key, a guessed key, or a hello on the players' link", () => {
    const c = withCoDm();
    for (const invite of ["k", "guess", ""]) {
      const r = coDm(c, "alice", { t: "codm-hello", v, invite, name: "Alice" });
      expect(r.campaign.coDms?.alice).toBeUndefined();
      expect(JSON.stringify(r.replies)).not.toContain("SECRET");
      expect(JSON.stringify(r.replies)).not.toContain("Sunken Bell");
      expect(coDmView(r.campaign, "alice", new Set())).toBeNull();
    }
    const hello = handlePlayerMessage(c, "alice", { t: "codm-hello", v, invite: "SECRET-codm-key", name: "Alice" }, content, newId);
    expect(hello.changed).toBe(false);
    expect(hello.campaign.coDms?.alice).toBeUndefined();
  });

  it("never lets the co-DM key or room reach players, the display or a co-DM", () => {
    const c = withCoDm();
    for (const text of [...wire(c), JSON.stringify(coDmView(c, "sam", new Set(["alice"])))]) {
      expect(text).not.toContain("SECRET-codm");
    }
    // The co-DM sees the DM's secrets, so the view is real.
    expect(JSON.stringify(coDmView(c, "sam", new Set()))).toContain("SECRET villain's plan");
  });

  it("gives a revoked co-DM nothing new and takes none of their commands", () => {
    const before = withCoDm();
    const c = revokeCoDm(before);
    expect(coDmAudience(c, ["sam"])).toEqual([]);
    expect(coDmView(c, "sam", new Set())).toBeNull();
    for (const command of forged) expect(coDm(c, "sam", { t: "codm", v, commandId: "late", command })).toEqual({ campaign: c, replies: [], changed: false });
    // Saying hello again with the old key is refused, and a new invite doesn't revive it.
    expect(coDm(c, "sam", { t: "codm-hello", v, invite: "SECRET-codm-key", name: "Sam" }).replies[0]!.msg.t).toBe("denied");
    const again = inviteCoDm(c, "room-2", "key-2");
    expect(coDm(again, "sam", { t: "codm-hello", v, invite: "SECRET-codm-key", name: "Sam" }).campaign.coDms).toEqual({});
    expect(coDmAudience(again, ["sam"])).toEqual([]);
  });
});
