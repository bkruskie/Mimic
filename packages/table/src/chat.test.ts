import { describe, expect, it } from "vitest";
import {
  CHAT_KEEP,
  PROTOCOL_VERSION,
  createCampaign,
  dmChat,
  exportCampaign,
  handleCoDmMessage,
  handlePlayerMessage,
  importCampaign,
  inviteCoDm,
  macroLines,
  parseMacro,
  parseRandomTable,
  rollOnTable,
  setRandomTables,
  shuffleTable,
  saveMacro,
  setCampaignMacros,
  parseChatCommand,
  parsePlayerMessage,
  playerView,
  publicChat,
  sayInChat,
  setDmName,
  whisperTarget,
  type HostCampaign,
} from "./index.js";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";

const v = PROTOCOL_VERSION;
let n = 0;
const newId = () => `c${++n}`;
function table(): HostCampaign {
  let c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "r", key: "k" });
  for (const [id, name] of [["alice", "Alice"], ["bob", "Bob"], ["cara", "Cara"]]) c = handlePlayerMessage(c, id!, { t: "hello", v, invite: "k", playerName: name! }, content, newId).campaign;
  return setDmName(c, "Morgan");
}
const send = (c: HostCampaign, from: string, msg: Record<string, unknown>) => handlePlayerMessage(c, from, { v, commandId: newId(), ...msg }, content, newId);
const chatFor = (c: HostCampaign, viewer: string) => (playerView(c, new Set(["alice", "bob", "cara"]), content, viewer).find((m) => m.t === "chat") as { lines: { text: string }[] }).lines.map((l) => l.text);

describe("reading a typed line", () => {
  it("says plain words, and reads /r, /gr, /w, /em and /desc", () => {
    expect(parseChatCommand("  hello   there ")).toEqual({ kind: "say", text: "hello there" });
    expect(parseChatCommand("/r 1d20+5 Stealth")).toEqual({ kind: "roll", dice: "1d20+5", label: "Stealth", secret: false });
    expect(parseChatCommand("/roll 2d6 + 3 fire damage")).toEqual({ kind: "roll", dice: "2d6+3", label: "fire damage", secret: false });
    expect(parseChatCommand("/gr 1d100")).toEqual({ kind: "roll", dice: "1d100", label: "", secret: true });
    expect(parseChatCommand("/w Wren meet me upstairs")).toEqual({ kind: "whisper", name: "Wren", text: "meet me upstairs" });
    expect(parseChatCommand("/em grins")).toEqual({ kind: "emote", text: "grins" });
    expect(parseChatCommand("/desc The bell tolls.")).toEqual({ kind: "desc", text: "The bell tolls." });
  });
  it("says what's missing in plain words", () => {
    expect(parseChatCommand("/r")).toMatchObject({ kind: "error", message: expect.stringContaining("/r 1d20+5") });
    expect(parseChatCommand("/w Wren")).toMatchObject({ kind: "error" });
    expect(parseChatCommand("/dance")).toMatchObject({ kind: "error", message: expect.stringContaining("no /dance command") });
    expect(parseChatCommand("   ")).toMatchObject({ kind: "error" });
  });
  it("finds a whisper's person by name, first name or the start of a name", () => {
    const people = [{ id: "a", names: ["Wren Ashdown", "Alice"] }, { id: "b", names: ["Brannoc", "Bob"] }, { id: "c", names: ["Bram", "Cara"] }];
    expect(whisperTarget("wren", people)?.id).toBe("a");
    expect(whisperTarget("Bob", people)?.id).toBe("b");
    expect(whisperTarget("Bran", people)?.id).toBe("b");
    expect(whisperTarget("Br", people)).toBeNull();
    expect(whisperTarget("Zed", people)).toBeNull();
  });
});

describe("the table chat", () => {
  it("reaches everyone, by name", () => {
    const c = send(table(), "alice", { t: "chat", text: "Is anyone else hungry?", to: null, emote: false }).campaign;
    expect(chatFor(c, "bob")).toEqual(["Is anyone else hungry?"]);
    expect(publicChat(c, "alice")[0]).toMatchObject({ name: "Alice", mine: true });
    expect(publicChat(c, "bob")[0]).toMatchObject({ name: "Alice", mine: false });
    expect(JSON.stringify(publicChat(c, "bob"))).not.toContain('"by"');
  });
  it("keeps a whisper to the players it names (and the DM, who is told)", () => {
    const c = send(table(), "alice", { t: "chat", text: "I'll take the left door", to: ["bob"], emote: false }).campaign;
    expect(chatFor(c, "bob")).toEqual(["I'll take the left door"]);
    expect(chatFor(c, "alice")).toEqual(["I'll take the left door"]);
    expect(chatFor(c, "cara")).toEqual([]);
    expect(publicChat(c, "bob")[0]!.whisper).toEqual(["Bob", "Morgan"]);
    expect(dmChat(c, { kind: "dm" })[0]!.whisper).toEqual(["Bob", "Morgan"]);
    // A whisper to the DM alone.
    const d = send(table(), "alice", { t: "chat", text: "I pocket the ring", to: [], emote: false }).campaign;
    expect(chatFor(d, "bob")).toEqual([]);
    expect(dmChat(d, { kind: "dm" })[0]!.text).toBe("I pocket the ring");
  });
  it("lets the DM speak as an NPC and narrate; players can't", () => {
    let c = sayInChat(table(), { kind: "dm" }, { text: "Who goes there?", as: "Harbour guard" }, newId)!;
    c = sayInChat(c, { kind: "dm" }, { text: "Fog rolls in off the water.", desc: true }, newId)!;
    expect(publicChat(c, "alice").map((l) => [l.name, l.text, l.desc ?? false])).toEqual([
      ["Harbour guard", "Who goes there?", false],
      ["", "Fog rolls in off the water.", true],
    ]);
    expect(dmChat(c, { kind: "dm" })[0]).toMatchObject({ name: "Harbour guard", realName: "Morgan" });
    expect(sayInChat(c, { kind: "member", id: "alice" }, { text: "x", as: "The king" }, newId)).toBeNull();
    expect(sayInChat(c, { kind: "member", id: "alice" }, { text: "x", desc: true }, newId)).toBeNull();
  });
  it("refuses empty lines, strangers and whispers to people not in the game", () => {
    expect(send(table(), "alice", { t: "chat", text: "   ", to: null, emote: false }).changed).toBe(false);
    expect(send(table(), "zed", { t: "chat", text: "hi", to: null, emote: false }).changed).toBe(false);
    expect(send(table(), "alice", { t: "chat", text: "hi", to: ["zed"], emote: false }).changed).toBe(false);
    expect(parsePlayerMessage({ t: "chat", v, commandId: "x", text: "hi", to: null })).toBeNull();
  });
  it("keeps only the latest lines, and none go into a backup", () => {
    let c = table();
    for (let i = 0; i < CHAT_KEEP + 5; i++) c = sayInChat(c, { kind: "dm" }, { text: `line ${i}` }, newId)!;
    expect(c.chat).toHaveLength(CHAT_KEEP);
    expect(c.chat![0]!.text).toBe("line 5");
    expect(JSON.stringify(exportCampaign(c))).not.toContain("line 5");
  });
  it("takes a co-DM's lines, as an NPC too", () => {
    const ctx = { content, newId, connected: new Set<string>() };
    let c = handleCoDmMessage(inviteCoDm(table(), "cr", "ck"), "sam", { t: "codm-hello", v, invite: "ck", name: "Sam" }, ctx).campaign;
    c = handleCoDmMessage(c, "sam", { t: "codm", v, commandId: newId(), command: { c: "chat", text: "Psst.", to: ["alice"], as: "Hooded figure", emote: false, desc: false } }, ctx).campaign;
    expect(publicChat(c, "alice")[0]).toMatchObject({ name: "Hooded figure", text: "Psst." });
    expect(publicChat(c, "bob")).toHaveLength(0);
  });
});

describe("macros", () => {
  it("are tidied: a name, and up to ten non-blank lines", () => {
    expect(parseMacro({ id: "m1", name: "  Longsword  ", text: "/r 1d20+5 Attack\n\n  /r 1d8+3 Damage  \n" })).toEqual({ id: "m1", name: "Longsword", text: "/r 1d20+5 Attack\n/r 1d8+3 Damage" });
    expect(parseMacro({ id: "m1", name: "", text: "/r 1d20" })).toBeNull();
    expect(parseMacro({ id: "m1", name: "x", text: "   \n " })).toBeNull();
    expect(macroLines(Array.from({ length: 15 }, (_, i) => `line ${i}`).join("\n"))).toHaveLength(10);
  });
  it("are added or replaced by id", () => {
    const one = saveMacro([], { id: "a", name: "A", text: "hi" });
    expect(saveMacro(one, { id: "a", name: "A2", text: "hello" })).toEqual([{ id: "a", name: "A2", text: "hello" }]);
    expect(saveMacro(one, { id: "b", name: "B", text: "yo" })).toHaveLength(2);
  });
  it("the DM's go with the campaign into its backup and back, and stay off players' devices", () => {
    const c = setCampaignMacros(table(), [{ id: "m", name: "Guard", text: "/desc A bell rings." }]);
    const file = exportCampaign(c);
    const back = importCampaign(JSON.parse(JSON.stringify(file)), content, { room: "r2", key: "k2" }).campaign;
    expect(back.macros).toEqual([{ id: "m", name: "Guard", text: "/desc A bell rings." }]);
    expect(JSON.stringify(playerView(c, new Set(["alice"]), content, "alice"))).not.toContain("bell rings");
  });
});

describe("random tables", () => {
  const roads = { id: "t", name: "Road", entries: ["Wolves", "A cart", "Rain"] };
  it("are tidied and kept in backups", () => {
    expect(parseRandomTable({ ...roads, entries: ["  Wolves ", "", "A cart"] })!.entries).toEqual(["Wolves", "A cart"]);
    expect(parseRandomTable({ ...roads, entries: [] })).toBeNull();
    const c = setRandomTables(table(), [roads]);
    const back = importCampaign(JSON.parse(JSON.stringify(exportCampaign(c))), content, { room: "r", key: "k" }).campaign;
    expect(back.randomTables).toEqual([roads]);
  });
  it("roll into the chat, for everyone or the DM's side only", () => {
    const c = setRandomTables(table(), [roads]);
    const r = rollOnTable(c, "t", 0.5, false, newId)!;
    expect(r.entry).toBe("A cart");
    expect(publicChat(r.campaign, "alice").at(-1)).toMatchObject({ text: "Road: A cart", desc: true });
    const s = rollOnTable(c, "t", 0.99, true, newId)!;
    expect(publicChat(s.campaign, "alice")).toHaveLength(0);
    expect(dmChat(s.campaign, { kind: "dm" }).at(-1)!.text).toBe("Road: Rain");
  });
  it("draw like cards: nothing twice until shuffled", () => {
    let c = setRandomTables(table(), [{ ...roads, noRepeats: true, drawn: [] }]);
    const got: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = rollOnTable(c, "t", 0, false, newId)!;
      got.push(r.entry!);
      c = r.campaign;
    }
    expect(got.sort()).toEqual(["A cart", "Rain", "Wolves"]);
    expect(rollOnTable(c, "t", 0, false, newId)!.entry).toBeNull();
    expect(shuffleTable(c, "t").randomTables![0]!.drawn).toEqual([]);
  });
});
