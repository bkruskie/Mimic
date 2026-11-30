import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  addMap,
  coDmAudience,
  coDmView,
  coDmUpdate,
  createCampaign,
  exportCampaign,
  handleCoDmMessage,
  handlePlayerMessage,
  inviteCoDm,
  parseCoDmHostMessage,
  parseCoDmMessage,
  revokeCoDm,
  saveHandout,
  setActiveMap,
  setDmName,
  startCombat,
  addCombatant,
  coDmCodeCurrent,
  decodeLanCode,
  encodeLanCode,
  LAN_CO_DM_PREFIX,
  type HostCampaign,
} from "./index.js";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";

const v = PROTOCOL_VERSION;
const SDP = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=fingerprint:sha-256 AB:CD\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
let n = 0;
const newId = () => `id${++n}`;
const ctx = (connected: string[] = ["alice"]) => ({ content, newId, connected: new Set(connected) });

function game(): HostCampaign {
  let c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "r", key: "player-key" });
  c = handlePlayerMessage(c, "alice", { t: "hello", v, invite: "player-key", playerName: "Alice" }, content, newId).campaign;
  c = setDmName(c, "Morgan");
  c = addMap(c, {
    id: "docks",
    name: "The docks",
    width: 1000,
    height: 500,
    grid: { size: 100, offsetX: 0, offsetY: 0 },
    revealed: [],
    tokens: [{ id: "ogre-token", name: "Ogre", x: 5, y: 2, memberId: null, hidden: false, color: "#D9476B" }],
    doors: [{ index: 3, open: false }],
  });
  c = setActiveMap(c, "docks");
  c = saveHandout(c, { id: "letter", title: "A wet letter", body: "Meet me at the bell.", imageId: null });
  c = startCombat(c, newId);
  c = addCombatant(c, { id: "ogre", name: "Ogre", initiative: 12, hidden: true, hp: { current: 59, max: 59 }, tokenId: "ogre-token" });
  c = inviteCoDm(c, "codm-room", "codm-key");
  return c;
}

/** Sam joins as co-DM. */
function withSam(): HostCampaign {
  return handleCoDmMessage(game(), "sam", { t: "codm-hello", v, invite: "codm-key", name: "Sam" }, ctx()).campaign;
}
const cmd = (c: HostCampaign, command: unknown, commandId = newId(), from = "sam", connected?: string[]) =>
  handleCoDmMessage(c, from, { t: "codm", v, commandId, command }, ctx(connected));

describe("joining as a co-DM", () => {
  it("needs the co-DM key, and is welcomed with the campaign and the DM's name", () => {
    const r = handleCoDmMessage(game(), "sam", { t: "codm-hello", v, invite: "codm-key", name: "Sam" }, ctx());
    expect(r.campaign.coDms?.sam?.name).toBe("Sam");
    expect(r.replies[0]!.msg).toMatchObject({ t: "codm-welcome", campaign: "The Sunken Bell", dmName: "Morgan" });
    const wrong = handleCoDmMessage(game(), "eve", { t: "codm-hello", v, invite: "guess", name: "Eve" }, ctx());
    expect(wrong.campaign.coDms?.eve).toBeUndefined();
    expect(wrong.replies[0]!.msg.t).toBe("denied");
    expect(JSON.stringify(wrong.replies)).not.toContain("Sunken Bell");
  });

  it("replaces the same person's older device identity after a reload", () => {
    let c = withSam();
    c = handleCoDmMessage(c, "sam-2", { t: "codm-hello", v, invite: "codm-key", name: "sam" }, ctx()).campaign;
    expect(Object.keys(c.coDms ?? {})).toEqual(["sam-2"]);
  });

  it("gets the DM audience's view, secrets included, but no keys", () => {
    const view = coDmView(withSam(), "sam", new Set(["alice", "sam"]))!;
    expect(view).toMatchObject({ campaign: "The Sunken Bell", dmName: "Morgan", you: "Sam", connected: ["alice"] });
    expect(view.game.combat!.combatants.some((x) => x.hidden)).toBe(true);
    expect(view.game.handouts!.map((h) => h.id)).toEqual(["letter"]);
    const text = JSON.stringify(view);
    expect(text).not.toContain("player-key");
    expect(text).not.toContain("codm-key");
    expect(text).not.toContain("codm-room");
    expect(coDmView(withSam(), "alice", new Set())).toBeNull();
  });

  it("includes a player's roll sent to the DM only, marked as sent privately", () => {
    const c = handlePlayerMessage(withSam(), "alice", { t: "roll", v, commandId: "insight", roll: { characterName: "Wren", label: "Insight", expression: "1d20+3", total: 15, breakdown: "12 + 3", visibility: "dm" } }, content, newId).campaign;
    const view = coDmView(c, "sam", new Set(["alice"]))!;
    expect(view.game.rolls.at(-1)).toMatchObject({ by: "Alice", characterName: "Wren", label: "Insight", visibility: "dm", sentPrivately: true });
    // And it travels in the changes sent after the whole view, as the DM's own secret rolls do.
    const first = coDmUpdate(null, coDmView(withSam(), "sam", new Set(["alice"]))!, true);
    const next = coDmUpdate(first.sent, view, true);
    expect(next.msg?.t).toBe("codm-patch");
    expect(JSON.stringify(next.msg)).toContain("Insight");
  });

  it("is never in a backup", () => {
    const file = JSON.stringify(exportCampaign(withSam()));
    expect(file).not.toContain("codm-key");
    expect(file).not.toContain('"sam"');
  });
});

describe("a co-DM's commands", () => {
  it("run the fight: turns, hit points, hiding, adding and removing creatures", () => {
    let c = withSam();
    c = cmd(c, { c: "next-turn" }).campaign;
    expect(c.combat!.turnId).toBe("ogre");
    c = cmd(c, { c: "combatant", id: "ogre", hp: { current: 50, max: 59 }, hidden: false }).campaign;
    expect(c.combat!.combatants.find((x) => x.id === "ogre")).toMatchObject({ hp: { current: 50, max: 59 }, hidden: false });
    c = cmd(c, { c: "add-combatants", place: true, list: [{ name: "Goblin Warrior", initiative: 15, hidden: true, hp: { current: 10, max: 10 }, monsterId: "goblin-warrior", ac: 15, figure: "humanoid" }] }).campaign;
    const goblin = c.combat!.combatants.find((x) => x.name === "Goblin Warrior")!;
    expect(goblin).toMatchObject({ hidden: true, monsterId: "goblin-warrior" });
    expect(goblin).not.toHaveProperty("figure");
    expect(c.maps![0]!.tokens.find((t) => t.id === goblin.tokenId)).toMatchObject({ hidden: true, fight: true, figure: "humanoid" });
    c = cmd(c, { c: "remove-combatant", id: goblin.id }).campaign;
    expect(c.combat!.combatants.some((x) => x.id === goblin.id)).toBe(false);
    c = cmd(c, { c: "end-combat" }).campaign;
    expect(c.combat).toBeNull();
  });

  it("can't touch a player character's hit points or hide them, or remove them from the fight", () => {
    const c = withSam();
    const player = c.combat!.combatants.find((x) => x.memberId === "alice");
    // Alice shared no character, so the fight has only the ogre; add her as a combatant the way the DM would.
    expect(player).toBeUndefined();
    const withAlice: HostCampaign = { ...c, combat: { ...c.combat!, combatants: [...c.combat!.combatants, { id: "wren", name: "Wren", initiative: 10, memberId: "alice", hidden: false, hp: null }] } };
    for (const command of [{ c: "combatant", id: "wren", hidden: true }, { c: "combatant", id: "wren", hp: { current: 1, max: 1 } }, { c: "remove-combatant", id: "wren" }]) {
      expect(cmd(withAlice, command).changed).toBe(false);
    }
    expect(cmd(withAlice, { c: "combatant", id: "wren", initiative: 18 }).campaign.combat!.combatants.find((x) => x.id === "wren")!.initiative).toBe(18);
  });

  it("move any token and reveal squares, on the map in play only", () => {
    let c = withSam();
    c = cmd(c, { c: "move", mapId: "docks", tokenId: "ogre-token", x: 1, y: 1 }).campaign;
    expect(c.maps![0]!.tokens[0]).toMatchObject({ x: 1, y: 1 });
    expect(cmd(c, { c: "move", mapId: "docks", tokenId: "ogre-token", x: 99, y: 1 }).changed).toBe(false);
    expect(cmd(c, { c: "move", mapId: "elsewhere", tokenId: "ogre-token", x: 2, y: 1 }).changed).toBe(false);
    c = cmd(c, { c: "reveal", mapId: "docks", cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }], revealed: true }).campaign;
    expect(c.maps![0]!.revealed).toEqual([0, 1]);
    c = cmd(c, { c: "door", mapId: "docks", x: 3, y: 0 }).campaign;
    expect(c.maps![0]!.doors).toEqual([{ index: 3, open: true }]);
    // Drawing a new door is prep, not play.
    expect(cmd(c, { c: "door", mapId: "docks", x: 4, y: 0 }).changed).toBe(false);
  });

  it("show handouts, roll in secret, and change a connected player's sheet", () => {
    let c = withSam();
    c = cmd(c, { c: "handout", id: "letter", revealed: true }).campaign;
    expect(c.handouts![0]!.revealed).toBe(true);
    c = cmd(c, { c: "roll", roll: { label: "Ambush check", expression: "1d20", total: 17, breakdown: "17", visibility: "dm" } }).campaign;
    expect(c.rolls.at(-1)).toMatchObject({ by: "Sam", characterName: "Co-DM", visibility: "dm" });
    const hurt = cmd(c, { c: "effect", userId: "alice", effect: { kind: "damage", amount: 4 } });
    expect(hurt.replies.find((r) => r.to === "alice")!.msg).toMatchObject({ t: "effect", effect: { kind: "damage", amount: 4 } });
    expect(cmd(c, { c: "effect", userId: "alice", effect: { kind: "damage", amount: 4 } }, newId(), "sam", []).replies.some((r) => r.to === "alice")).toBe(false);
  });

  it("apply once when resent, and are acknowledged either way", () => {
    let c = withSam();
    c = cmd(c, { c: "next-turn" }, "turn-1").campaign;
    const again = cmd(c, { c: "next-turn" }, "turn-1");
    expect(again.changed).toBe(false);
    expect(again.campaign.combat).toEqual(c.combat);
    expect(again.replies).toEqual([{ to: "sam", msg: { t: "ack", v, commandId: "turn-1" } }]);
  });

  it("keep their command ids apart from players'", () => {
    let c = withSam();
    c = cmd(c, { c: "next-turn" }, "same-id").campaign;
    expect(c.seen["codm:sam"]).toEqual(["same-id"]);
    expect(c.seen.sam).toBeUndefined();
  });
});

describe("the messages themselves", () => {
  it("refuse anything that isn't a co-DM play command", () => {
    for (const c of ["remove-member", "replace-invite", "delete-map", "delete-handout", "save-handout", "backup", "invite-co-dm", "set-grid", "campaign"]) {
      expect(parseCoDmMessage({ t: "codm", v, commandId: "c1", command: { c } })).toBeNull();
    }
    expect(parseCoDmMessage({ t: "codm", v, commandId: "c1", command: { c: "reveal", mapId: "m", revealed: true, cells: Array.from({ length: 20001 }, () => ({ x: 0, y: 0 })) } })).toBeNull();
    expect(parseCoDmMessage({ t: "codm", v, commandId: "c1", command: { c: "combatant", id: "x", hp: { current: "lots", max: 5 } } })).toBeNull();
    expect(parseCoDmMessage({ t: "codm", v, commandId: "../x", command: { c: "next-turn" } })).toBeNull();
    expect(parseCoDmMessage("hello")).toBeNull();
    const fighter = { name: "Rat", initiative: 3, hidden: false, hp: null };
    expect(parseCoDmMessage({ t: "codm", v, commandId: "c1", command: { c: "add-combatants", place: true, list: [{ ...fighter, figure: "beast" }] } })).not.toBeNull();
    expect(parseCoDmMessage({ t: "codm", v, commandId: "c1", command: { c: "add-combatants", place: true, list: [{ ...fighter, figure: "<img src=x>" }] } })).toBeNull();
    expect(parseCoDmMessage({ t: "codm", v, commandId: "c1", command: { c: "roll", roll: { label: "x".repeat(300000), expression: "1d20", total: 1, breakdown: "1", visibility: "dm" } } })).toBeNull();
  });

  it("from the host are checked on the co-DM's side too", () => {
    expect(parseCoDmHostMessage({ t: "codm-state", v, view: { campaign: "x" } })).toBeNull();
    expect(parseCoDmHostMessage({ t: "image", v, id: "a", data: "javascript:alert(1)" })).toBeNull();
    expect(parseCoDmHostMessage({ t: "codm-welcome", v, campaign: "The Sunken Bell", dmName: "Morgan" })).not.toBeNull();
  });
});

describe("ending co-DM access", () => {
  it("drops every co-DM at once and stops the old key working", () => {
    let c = revokeCoDm(withSam());
    expect(c.coDmInvite).toBeNull();
    expect(c.coDms).toEqual({});
    expect(coDmAudience(c, ["sam"])).toEqual([]);
    expect(coDmView(c, "sam", new Set())).toBeNull();
    expect(cmd(c, { c: "next-turn" })).toEqual({ campaign: c, replies: [], changed: false });
    expect(handleCoDmMessage(c, "sam", { t: "codm-hello", v, invite: "codm-key", name: "Sam" }, ctx()).replies[0]!.msg.t).toBe("denied");
    // A new invite has a new key: the old one still gets nothing.
    c = inviteCoDm(c, "room-2", "key-2");
    expect(handleCoDmMessage(c, "sam", { t: "codm-hello", v, invite: "codm-key", name: "Sam" }, ctx()).campaign.coDms).toEqual({});
  });
});

describe("a co-DM on the DM's network (ADR 0006, ADR 0009)", () => {
  /** What a co-DM's device reads from the DM's local co-DM code, as the DM's studio makes it. */
  const coDmCode = (c: HostCampaign) => encodeLanCode({ k: "codm-offer", sdp: SDP, campaign: c.name, key: c.coDmInvite!.key });
  const playerCode = (c: HostCampaign) => encodeLanCode({ k: "offer", sdp: SDP, campaign: c.name, key: c.key });
  const lanId = `${LAN_CO_DM_PREFIX}abc`;
  const hello = (c: HostCampaign, key: string, from = lanId) => handleCoDmMessage(c, from, { t: "codm-hello", v, invite: key, name: "Sam" }, ctx());

  it("becomes co-DM with the current co-DM key from the code, and gets the same view and commands", async () => {
    const c0 = game();
    const offer = await decodeLanCode(await coDmCode(c0), "codm-offer");
    expect(coDmCodeCurrent(offer.key, c0.coDmInvite?.key)).toBe(true);
    const r = hello(c0, offer.key);
    expect(r.replies[0]!.msg).toMatchObject({ t: "codm-welcome", campaign: "The Sunken Bell" });
    expect(coDmView(r.campaign, lanId, new Set(["alice"]))!.game.combat!.combatants.some((x) => x.hidden)).toBe(true);
    const turned = cmd(r.campaign, { c: "next-turn" }, newId(), lanId);
    expect(turned.changed).toBe(true);
    // Play only: a prep command from the local path is ignored like any other.
    expect(cmd(r.campaign, { c: "delete-map", mapId: "docks" }, newId(), lanId).changed).toBe(false);
  });

  it("can't be reached with a player's local code, and a co-DM code never seats a player", async () => {
    const c0 = game();
    const player = await decodeLanCode(await playerCode(c0), "offer");
    const asCoDm = hello(c0, player.key);
    expect(asCoDm.replies[0]!.msg.t).toBe("denied");
    expect(asCoDm.campaign.coDms?.[lanId]).toBeUndefined();
    // The co-DM key said as a player's hello is refused, so it never makes a party member.
    const coDm = await decodeLanCode(await coDmCode(c0), "codm-offer");
    const asPlayer = handlePlayerMessage(c0, "lan-eve", { t: "hello", v, invite: coDm.key, playerName: "Eve" }, content, newId);
    expect(asPlayer.replies[0]!.msg.t).toBe("denied");
    expect(asPlayer.campaign.members["lan-eve"]).toBeUndefined();
    // A co-DM's messages on the players' path are not player messages either.
    const forged = handlePlayerMessage(c0, "lan-eve", { t: "codm-hello", v, invite: coDm.key, name: "Eve" }, content, newId);
    expect(forged.campaign.coDms?.["lan-eve"]).toBeUndefined();
  });

  it("stops working once co-DM access is ended or the invite replaced", async () => {
    const c0 = game();
    const offer = await decodeLanCode(await coDmCode(c0), "codm-offer");
    const joined = hello(c0, offer.key).campaign;
    for (const after of [revokeCoDm(joined), inviteCoDm(joined, "room-2", "key-2")]) {
      // The DM's studio refuses the reply to an old code, and the old key is denied if it gets through.
      expect(coDmCodeCurrent(offer.key, after.coDmInvite?.key)).toBe(false);
      expect(hello(after, offer.key).replies[0]!.msg.t).toBe("denied");
      expect(hello(after, offer.key).campaign.coDms?.[lanId]).toBeUndefined();
      // The co-DM who joined with it gets nothing and changes nothing.
      expect(coDmView(after, lanId, new Set())).toBeNull();
      expect(cmd(after, { c: "next-turn" }, newId(), lanId)).toEqual({ campaign: after, replies: [], changed: false });
    }
  });
});
