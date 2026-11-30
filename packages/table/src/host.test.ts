/**
 * The host's rules: who may join, what each audience sees, and that resent commands apply once.
 * These mirror the security tests in docs/architecture.md that apply before the map exists.
 */
import { createCharacter, exportCharacter, srdContent as content, type Character } from "@mimicbox/ruleset-dnd5e";
import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  addDmRoll,
  createCampaign,
  decodeInvite,
  displayView,
  encodeInvite,
  handlePlayerMessage,
  parsePlayerMessage,
  playerView,
  removeMember,
  replaceInvite,
  type HostCampaign,
} from "./index.js";

let n = 0;
const newId = () => `id-${++n}`;
const v = PROTOCOL_VERSION;
const hero = (name: string): Character => {
  const c = createCharacter(content, { name, classId: "fighter", speciesId: "human", backgroundId: "soldier" });
  return { ...c, notes: { ...c.notes, backstory: "A secret only my DM knows." } };
};

function joined(): HostCampaign {
  let c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "room-1", key: "key-1" });
  c = handlePlayerMessage(c, "alice", { t: "hello", v, invite: "key-1", playerName: "Alice" }, content, newId).campaign;
  c = handlePlayerMessage(c, "bob", { t: "hello", v, invite: "key-1", playerName: "Bob" }, content, newId).campaign;
  return c;
}

describe("joining", () => {
  it("welcomes a device with the right key", () => {
    const c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "room-1", key: "key-1" });
    const r = handlePlayerMessage(c, "alice", { t: "hello", v, invite: "key-1", playerName: "Alice" }, content, newId);
    expect(r.replies).toEqual([{ to: "alice", msg: { t: "welcome", v, campaign: "The Sunken Bell", memberId: "alice", privateRolls: true } }]);
    expect(r.campaign.members.alice?.playerName).toBe("Alice");
  });

  it("denies a wrong or replaced key", () => {
    let c = joined();
    c = replaceInvite(c, "room-2", "key-2");
    const r = handlePlayerMessage(c, "mallory", { t: "hello", v, invite: "key-1", playerName: "M" }, content, newId);
    expect(r.replies[0]!.msg.t).toBe("denied");
    expect(r.campaign.members.mallory).toBeUndefined();
  });

  it("ignores anything but hello from a device that hasn't joined", () => {
    const c = joined();
    const r = handlePlayerMessage(c, "mallory", { t: "roll", v, commandId: "c1", roll: { characterName: "X", label: "Hack", expression: "1d20", total: 20, breakdown: "20" } }, content, newId);
    expect(r).toEqual({ campaign: c, replies: [], changed: false });
  });

  it("asks the DM to update when a player's app is newer", () => {
    const r = handlePlayerMessage(joined(), "alice", { t: "hello", v: v + 1, invite: "key-1", playerName: "Alice" }, content, newId);
    expect(r.replies[0]!.msg).toMatchObject({ t: "denied", reason: expect.stringMatching(/update Mimic Box/) });
  });

  it("removing a member stops their commands", () => {
    const c = removeMember(joined(), "bob");
    const r = handlePlayerMessage(c, "bob", { t: "character", v, commandId: "c1", character: exportCharacter(hero("Bram"), content).character }, content, newId);
    expect(r.changed).toBe(false);
  });
});

describe("commands", () => {
  it("validates a shared character and stores the working copy", () => {
    const r = handlePlayerMessage(joined(), "alice", { t: "character", v, commandId: "c1", character: hero("Wren") }, content, newId);
    expect(r.changed).toBe(true);
    expect(r.campaign.members.alice?.character?.name).toBe("Wren");
    const bad = handlePlayerMessage(joined(), "alice", { t: "character", v, commandId: "c2", character: { ruleset: "dnd5e-2024", schemaVersion: 99 } }, content, newId);
    expect(bad.replies[0]!.msg).toMatchObject({ t: "denied", reason: expect.stringMatching(/newer version/) });
  });

  it("applies a command resent after a dropped connection only once", () => {
    let c = joined();
    const roll = { t: "roll", v, commandId: "r1", roll: { characterName: "Wren", label: "Stealth", expression: "1d20+7", total: 19, breakdown: "12 + 7" } };
    c = handlePlayerMessage(c, "alice", roll, content, newId).campaign;
    const again = handlePlayerMessage(c, "alice", roll, content, newId);
    expect(again.changed).toBe(false);
    expect(again.replies).toEqual([{ to: "alice", msg: { t: "ack", v, commandId: "r1" } }]);
    expect(again.campaign.rolls).toHaveLength(1);
  });

  it("keeps a player's DM-only roll for the DM, marked as sent privately", () => {
    let c = joined();
    const send = (commandId: string, visibility?: unknown) =>
      handlePlayerMessage(c, "alice", { t: "roll", v, commandId, roll: { characterName: "Wren", label: "Insight", expression: "1d20+3", total: 15, breakdown: "12 + 3", ...(visibility === undefined ? {} : { visibility }) } }, content, newId);
    const secret = send("p1", "dm");
    expect(secret.changed).toBe(true);
    expect(secret.replies).toEqual([{ to: "alice", msg: { t: "ack", v, commandId: "p1" } }]);
    expect(secret.campaign.rolls.at(-1)).toMatchObject({ by: "Alice", characterName: "Wren", label: "Insight", visibility: "dm", sentPrivately: true });
    c = secret.campaign;
    // Public, said or unsaid (a player from before the choice sends none), and never marked private.
    for (const [id, vis] of [["p2", "public"], ["p3", undefined]] as const) {
      const r = send(id, vis);
      expect(r.campaign.rolls.at(-1)!.visibility).toBe("public");
      expect(r.campaign.rolls.at(-1)!.sentPrivately).toBeUndefined();
    }
    // Anything else is refused outright, "self" included: a roll kept to oneself is never sent.
    for (const vis of ["self", "everyone", "DM", "", null, 1, { dm: true }]) {
      expect(parsePlayerMessage({ t: "roll", v, commandId: "p4", roll: { characterName: "Wren", label: "Insight", expression: "1d20", total: 3, breakdown: "3", visibility: vis } })).toBeNull();
      expect(send("p4", vis)).toEqual({ campaign: c, replies: [], changed: false });
    }
    // A player can't mark their own public roll as sent privately, or forge its sender.
    const forged = handlePlayerMessage(c, "alice", { t: "roll", v, commandId: "p5", roll: { characterName: "Wren", label: "Luck", expression: "1d20", total: 20, breakdown: "20", sentPrivately: true, by: "DM", visibility: "public" } }, content, newId);
    expect(forged.campaign.rolls.at(-1)).toMatchObject({ by: "Alice", visibility: "public" });
    expect(forged.campaign.rolls.at(-1)!.sentPrivately).toBeUndefined();
  });

  it("never shows a player's DM-only roll to the other players or the display", () => {
    let c = joined();
    c = handlePlayerMessage(c, "alice", { t: "roll", v, commandId: "p1", roll: { characterName: "Wren", label: "Insight", expression: "1d20+3", total: 15, breakdown: "12 + 3", visibility: "dm" } }, content, newId).campaign;
    c = handlePlayerMessage(c, "bob", { t: "roll", v, commandId: "p2", roll: { characterName: "Bram", label: "Athletics", expression: "1d20+5", total: 9, breakdown: "4 + 5" } }, content, newId).campaign;
    for (const viewer of ["alice", "bob", null]) {
      const text = JSON.stringify(playerView(c, new Set(["alice", "bob"]), content, viewer));
      expect(text).not.toContain("Insight");
      expect(text).toContain("Athletics");
    }
    const display = displayView(c, new Set(["alice", "bob"]), content);
    expect(display.rolls.map((r) => r.label)).toEqual(["Athletics"]);
    // No trace of it at all: not even the mark that one was sent.
    expect(JSON.stringify(display)).not.toContain("sentPrivately");
  });

  it("rejects malformed and oversized messages without a crash", () => {
    expect(parsePlayerMessage(null)).toBeNull();
    expect(parsePlayerMessage({ t: "roll", v, commandId: "bad id with spaces", roll: {} })).toBeNull();
    expect(parsePlayerMessage({ t: "roll", v, commandId: "r", roll: { characterName: "A", label: "B", expression: "1d20", total: Infinity, breakdown: "" } })).toBeNull();
    expect(parsePlayerMessage({ t: "character", v, commandId: "c", character: { blob: "x".repeat(300 * 1024) } })).toBeNull();
    expect(parsePlayerMessage({ t: "teleport", v })).toBeNull();
    expect(handlePlayerMessage(joined(), "alice", "not json at all", content, newId).changed).toBe(false);
  });
});

describe("what each audience sees", () => {
  let c = joined();
  c = handlePlayerMessage(c, "alice", { t: "character", v, commandId: "c1", character: hero("Wren") }, content, newId).campaign;
  c = addDmRoll(c, { by: "DM", characterName: "Goblin boss", label: "Ambush", expression: "1d20+4", total: 22, breakdown: "18 + 4", visibility: "dm" }, newId);
  c = addDmRoll(c, { by: "DM", characterName: "Ogre", label: "Club", expression: "2d8+4", total: 13, breakdown: "9 + 4", visibility: "public" }, newId);
  const connected = new Set(["alice"]);

  it("players get summaries and public rolls, never DM-only rolls or private notes", () => {
    const [party, rolls] = playerView(c, connected, content);
    const wire = JSON.stringify([party, rolls]);
    expect(wire).not.toContain("Ambush");
    expect(wire).not.toContain("A secret only my DM knows");
    expect(wire).not.toContain("inventory");
    expect(rolls).toMatchObject({ t: "rolls", rolls: [{ label: "Club" }] });
    expect(party).toMatchObject({
      t: "party",
      members: [
        { userId: "alice", playerName: "Alice", connected: true, character: { name: "Wren", classSummary: "Fighter 1" } },
        { userId: "bob", playerName: "Bob", connected: false, character: null },
      ],
    });
  });

  it("the display gets the same player-safe view", () => {
    const d = displayView(c, connected, content);
    expect(JSON.stringify(d)).not.toContain("Ambush");
    expect(d.rolls.map((r) => r.label)).toEqual(["Club"]);
  });
});

describe("invite links", () => {
  it("round-trip and reject damaged codes", () => {
    const invite = { room: "r", key: "k", host: "host-id", campaign: "The Sunken Bell", relays: ["wss://relay.example"] };
    expect(decodeInvite(encodeInvite(invite))).toEqual(invite);
    expect(() => decodeInvite("not-a-code")).toThrow(/damaged/);
    expect(decodeInvite(encodeInvite({ ...invite, relays: ["javascript:alert(1)"] })).relays).toBeUndefined();
  });
});

describe("handouts", () => {
  it("stay on the DM's device until revealed, and leave every view when hidden again", async () => {
    const { saveHandout, setHandoutRevealed } = await import("./index.js");
    let c = joined();
    c = saveHandout(c, { id: "h1", title: "The ferryman's letter", body: "Meet me at the **Sunken Bell**." });
    c = saveHandout(c, { id: "h2", title: "Villain's plan", body: "Flood the lower city." });
    const hidden = JSON.stringify([playerView(c, new Set(["alice"]), content), displayView(c, new Set(), content)]);
    expect(hidden).not.toContain("ferryman");
    expect(hidden).not.toContain("Flood the lower city");

    c = setHandoutRevealed(c, "h1", true);
    const [, , handouts] = playerView(c, new Set(["alice"]), content);
    expect(handouts).toMatchObject({ t: "handouts", handouts: [{ id: "h1", title: "The ferryman's letter" }] });
    expect(displayView(c, new Set(), content).spotlight?.title).toBe("The ferryman's letter");
    expect(JSON.stringify(playerView(c, new Set(["alice"]), content))).not.toContain("Flood the lower city");

    c = setHandoutRevealed(c, "h1", false);
    expect(JSON.stringify(playerView(c, new Set(["alice"]), content))).not.toContain("ferryman");
    expect(displayView(c, new Set(), content).spotlight).toBeNull();
  });
});
