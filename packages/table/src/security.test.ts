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
  campaignImageIds,
  sharedImageIds,
  PROTOCOL_VERSION,
  addArt,
  addCombatant,
  addDmRoll,
  addLogNote,
  addMap,
  copyToCampaign,
  emptyPick,
  addFromLibrary,
  emptyLibrary,
  keepCreature,
  logChanges,
  endSession,
  shareRecap,
  pickEverything,
  runEncounter,
  saveToLibrary,
  beginScene,
  createCampaign,
  displayView,
  handlePlayerMessage,
  handleCoDmMessage,
  coDmAudience,
  coDmUpdate,
  coDmView,
  applyCoDmUpdate,
  parseCoDmHostMessage,
  MAX_CO_DM_VIEW_BYTES,
  inviteCoDm,
  revokeCoDm,
  parsePlayerMessage,
  placePin,
  placeTemplate,
  playerView,
  saveEncounter,
  saveAdventure,
  saveHandout,
  saveScene,
  saveWorldEntry,
  setActiveMap,
  setDark,
  setHandoutRevealed,
  setCreatureCondition,
  setRevealed,
  showArt,
  startCombat,
  startSession,
  toggleLight,
  tokenConditions,
  updateCombatant,
  type HostCampaign,
} from "./index.js";
import { blankCreature, srdContent as content } from "@mimicbox/ruleset-dnd5e";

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
      // A familiar handed to Alice, then hidden by the DM: not even Alice receives it.
      { id: "SECRET-familiar", name: "SECRET familiar", x: 3, y: 0, memberId: null, hidden: true, color: "#D9476B", controller: "alice" },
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
  // A PDF handout, hidden, and a shown one: only the shown one's pages are named or sent.
  c = saveHandout(c, { id: "SECRET-pdf", title: "SECRET cult ledger", body: "", imageId: null, pages: ["SECRET-page-1", "SECRET-page-2"] });
  c = saveHandout(c, { id: "tide-table", title: "Tide table", body: "", imageId: null, pages: ["tide-page-1", "tide-page-2"] });
  c = setHandoutRevealed(c, "tide-table", true);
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
  // Alice's Insight check, sent to the DM only, while the session log runs (the studio logs every change this way).
  {
    const before = c;
    c = handlePlayerMessage(c, "alice", { t: "roll", v, commandId: "SECRET-insight", roll: { characterName: "Wren", label: "SECRET insight check", expression: "1d20+3", total: 23, breakdown: "20 + 3", flag: "crit", visibility: "dm" } }, content, newId).campaign;
    c = logChanges(before, c, "2026-11-28T19:02:00.000Z");
  }
  c = startCombat(c, newId);
  c = addCombatant(c, { id: "SECRET-combatant", name: "SECRET hidden in the turn order", initiative: 30, hidden: true, hp: { current: 59, max: 59 } });
  // A hidden creature's condition (Invisible is on no one else), and a visible one's duration, which is the DM's.
  c = setCreatureCondition(c, "SECRET-combatant", "Invisible", 5);
  c = addCombatant(c, { id: "gull", name: "Angry gull", initiative: 3, hidden: false, hp: null });
  c = setCreatureCondition(c, "gull", "Prone", 7);
  // Map tokens of fighting creatures, with conditions: the hidden assassin's (Blinded is on no one else), a visible
  // crab on a revealed square, and the lurker in the fog, whose token players never receive (Deafened, also unique).
  c = { ...c, maps: c.maps!.map((m) => (m.id === "docks" ? { ...m, tokens: [...m.tokens, { id: "crab-token", name: "Crab", x: 4, y: 0, memberId: null, hidden: false, color: "#D9476B" }] } : m)) };
  c = addCombatant(c, { id: "crab", name: "Crab", initiative: 2, hidden: false, hp: null, tokenId: "crab-token" });
  c = setCreatureCondition(c, "crab", "Grappled", null);
  c = addCombatant(c, { id: "lurker", name: "Lurker", initiative: 1, hidden: false, hp: null, tokenId: "SECRET-lurker" });
  c = setCreatureCondition(c, "lurker", "Deafened", 2);
  c = updateCombatant(c, "SECRET-combatant", { tokenId: "SECRET-assassin" });
  c = setCreatureCondition(c, "SECRET-combatant", "Blinded", null);
  c = setDark(c, "docks", true);
  c = toggleLight(c, "docks", { id: "SECRET-light", x: 2, y: 2, radius: 3 });
  // Area templates: one only the DM sees, and Alice's fireball over the fog, where the lurker and the treasure pin are.
  c = placeTemplate(c, { kind: "dm" }, { shape: "cube", size: 20, origin: { x: 500, y: 100 }, toward: { x: 900, y: 100 } }, () => "SECRET-dm-template", { dmOnly: true })!;
  c = handlePlayerMessage(c, "alice", { t: "template", v, commandId: "fireball", template: { shape: "sphere", size: 20, origin: { x: 900, y: 400 }, toward: { x: 900, y: 400 } } }, content, newId).campaign;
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
    // The visible gull's condition shows; the hidden creature's, and every duration, don't.
    for (const text of [alice, bob, display]) {
      expect(text).toContain('"conditions":["Prone"]');
      expect(text).not.toContain("Invisible");
      expect(text).not.toContain("endsRound");
    }
    // Map markers come from the turn order: a creature names its token only to those who receive the token.
    for (const text of [alice, bob, display]) {
      expect(text).toContain('"conditions":["Grappled"],"tokenId":"crab-token"');
      expect(text).toContain('"conditions":["Deafened"]}'); // the lurker's line, without its token
      expect(text).not.toContain("Blinded");
      expect(text!.match(/"conditions":/g)).toHaveLength(3); // the turn order's three lines carry every condition sent
    }
    for (const view of [playerView(c, new Set(), content, "alice"), [displayView(c, new Set(), content)]].map((x) => JSON.parse(JSON.stringify(x)))) {
      const combat = view.find((m: { t: string }) => m.t === "combat" || m.t === "display").combat;
      const map = view.find((m: { t: string }) => m.t === "map" || m.t === "display").map;
      expect(Object.fromEntries(tokenConditions(map.tokens, combat.order, () => null))).toEqual({ "crab-token": ["Grappled"] });
    }
    // Players' journals have Mara, but not her secret or the hidden place she belongs to.
    expect(alice).toContain("A ferrywoman.");
    // The shown PDF handout's pages are named to players; the hidden one's never are.
    for (const text of [alice, bob]) expect(text).toContain('"pages":["tide-page-1","tide-page-2"]');
  });

  it("send only the pictures of what is shown: never a hidden handout's picture or PDF pages", () => {
    const c = everySecret();
    const sent = sharedImageIds(c);
    expect(sent).toEqual(expect.arrayContaining(["tide-page-1", "tide-page-2"]));
    expect(sent.join(" ")).not.toContain("SECRET");
    // Only the DM's own devices (backups, co-DMs) ever have them.
    expect(campaignImageIds(c)).toEqual(expect.arrayContaining(["SECRET-handout-image", "SECRET-page-1", "SECRET-page-2"]));
  });

  it("include a player's roll sent to the DM only: the DM and co-DMs have it, nobody else, nor the session log", () => {
    let c = everySecret();
    expect(c.rolls.find((r) => r.label === "SECRET insight check")).toMatchObject({ by: "Alice", visibility: "dm", sentPrivately: true });
    // Not Bob, not the display, and not Alice's own device either: her sheet keeps it in her own history.
    for (const text of wire(c)) {
      expect(text).not.toContain("insight");
      expect(text).not.toContain("sentPrivately");
    }
    // The log records only what the party saw, so the recap, even shared as a handout, never has it.
    expect(JSON.stringify(c.sessions)).not.toContain("insight");
    c = endSession(c, "2026-11-28T22:00:00.000Z");
    c = shareRecap(c, "SECRET-session", "recap-handout");
    expect(c.sessions![0]!.recap).not.toContain("insight");
    for (const text of wire(c)) expect(text).not.toContain("insight");
    // Co-DMs see it, as they see the DM's own secret rolls.
    c = inviteCoDm(c, "codm-room", "codm-key");
    c = handleCoDmMessage(c, "sam", { t: "codm-hello", v, invite: "codm-key", name: "Sam" }, { content, newId, connected: new Set() }).campaign;
    const samSees = JSON.stringify(coDmView(c, "sam", new Set(["alice", "bob"])));
    expect(samSees).toContain("SECRET insight check");
    expect(samSees).toContain("SECRET ambush check");
  });

  it("stay secret under area templates: a template carries its shape and its placer's name, and nothing it covers", () => {
    const c = everySecret();
    expect(c.templates).toHaveLength(2);
    for (const text of wire(c)) {
      const view = JSON.parse(text) as unknown;
      const maps = (Array.isArray(view) ? view.find((m: { t: string }) => m.t === "map").map : (view as { map: unknown }).map) as { templates: Record<string, unknown>[] };
      // Only Alice's, with nothing in it but where it is, what it is and whose it is.
      expect(maps.templates).toHaveLength(1);
      expect(Object.keys(maps.templates[0]!).sort()).toEqual(["id", "label", "mine", "origin", "shape", "size", "toward"]);
      expect(maps.templates[0]!.label).toBe("Alice");
    }
    // Only Alice may remove it.
    const [alice, bob, display] = wire(c);
    expect(alice).toContain('"mine":true');
    expect(bob).not.toContain('"mine":true');
    expect(display).not.toContain('"mine":true');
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
    for (const t of ["image", "tile", "map", "world", "handouts", "encounter", "scene", "session", "art", "sync", "templates"]) {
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

  it("stay secret when everything goes through the DM's library into a campaign, and a library creature fights", () => {
    // The DM's own creature, every word of it secret, in a hidden encounter group.
    const secretCreature = { ...blankCreature("SECRET-creature"), name: "SECRET bog hag", type: "SECRET fey", hp: "8d8+16", senses: "SECRET senses", actions: [{ section: "Actions" as const, name: "SECRET claws", attack: 5, damage: "2d6+3", text: "SECRET drowning grip" }] };
    let src = keepCreature(showArt(everySecret(), "SECRET-art"), secretCreature);
    src = saveEncounter(src, { id: "SECRET-hag-fight", name: "SECRET hag fight", notes: "SECRET", mapId: "docks", groups: [{ id: "g", name: "SECRET bog hag", count: 2, hidden: true, monsterId: "home:SECRET-creature", initiativeBonus: 2, hp: 52, hpFormula: "8d8+16", ac: 15, xp: 700 }] });
    const lib = saveToLibrary(emptyLibrary(), src, pickEverything({ ...emptyLibrary(), maps: src.maps!, world: src.world!, handouts: src.handouts!, encounters: src.encounters!, adventures: src.adventures!, scenes: src.scenes!, art: src.art!, creatures: src.creatures! }), newId).library;
    let other = createCampaign({ id: "other", name: "The Salt Road", room: "r2", key: "k2" });
    other = handlePlayerMessage(other, "alice", { t: "hello", v, invite: "k2", playerName: "Alice" }, content, newId).campaign;
    other = saveHandout(other, { id: "notice", title: "A notice", body: "Road closed.", imageId: null });
    other = setHandoutRevealed(other, "notice", true);
    let c = addFromLibrary(lib, other, pickEverything(lib), newId).campaign;
    expect(c.creatures!.map((x) => x.id)).toEqual(["SECRET-creature"]);
    const see = () => [JSON.stringify(playerView(c, new Set(["alice"]), content, "alice")), JSON.stringify(displayView(c, new Set(["alice"]), content))];
    for (const text of see()) {
      expect(text).not.toContain("SECRET");
      expect(text).toContain("A notice");
    }
    // Run the hag fight on its map, now shown: the creatures fight hidden, and their stat block stays with the DM.
    const fight = c.encounters!.find((e) => e.name === "SECRET hag fight")!;
    c = runEncounter(c, fight.id, { initiative: () => 15, hp: (g) => g.hp }, newId);
    expect(c.combat!.combatants.filter((x) => x.monsterId === "home:SECRET-creature")).toHaveLength(2);
    for (const text of see()) {
      expect(text).toContain("The docks");
      expect(text).not.toContain("SECRET");
      expect(text).not.toContain("home:");
    }
    // Revealed, a creature shows its name in the turn order, but nothing of its stat block.
    c = { ...c, combat: { ...c.combat!, combatants: c.combat!.combatants.map((x) => (x.monsterId ? { ...x, hidden: false, name: "Hag" } : x)) } };
    for (const text of see()) {
      expect(text).toContain("Hag");
      expect(text).not.toContain("SECRET");
      expect(text).not.toContain("home:");
    }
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
    // Templates only the DM sees are for the DM's side, co-DMs included.
    expect(JSON.stringify(coDmView(c, "sam", new Set()))).toContain("SECRET-dm-template");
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

  it("sends changes holding only what the whole view holds, and nothing to anyone else", () => {
    let c = withCoDm();
    let sent = coDmUpdate(null, coDmView(c, "sam", new Set(["alice"]))!, true).sent;
    let page = sent;
    let patches = 0;
    for (const command of forged) {
      c = coDm(c, "sam", { t: "codm", v, commandId: `cmd-${command.c}`, command }).campaign;
      c = addLogNote(c, "SECRET note for the DM", new Date().toISOString());
      const { msg, sent: next } = coDmUpdate(sent, coDmView(c, "sam", new Set(["alice"]))!, true);
      sent = next;
      if (!msg) continue;
      const text = JSON.stringify(msg);
      // Never the keys, rooms, invite or command history: a change is made from two whole views and nothing else.
      for (const leak of ["SECRET-codm", '"seen"', '"coDmInvite"', '"room"', '"key"', "cmd-"]) expect(text).not.toContain(leak);
      if (msg.t === "codm-patch") patches++;
      page = applyCoDmUpdate(page, parseCoDmHostMessage(JSON.parse(text)) as never)!;
      expect(page.view).toEqual(JSON.parse(JSON.stringify(coDmView(c, "sam", new Set(["alice"])))));
    }
    expect(patches).toBeGreaterThan(0);
    // Asking for the whole view is not a way in: a player's device asking gets nothing, and the campaign is unchanged.
    expect(coDm(c, "alice", { t: "codm-resync", v })).toEqual({ campaign: c, replies: [], changed: false });
    expect(coDm(revokeCoDm(c), "sam", { t: "codm-resync", v }).replies).toEqual([]);
  });

  it("reads changes from the host as strictly as the whole view, with a size limit", () => {
    const ok = { t: "codm-patch", v, seq: 2, change: { k: [["connected", { s: [] }]] } };
    expect(parseCoDmHostMessage(ok)).toEqual(ok);
    for (const bad of [
      { ...ok, seq: 0 },
      { ...ok, seq: 1.5 },
      { ...ok, seq: "2" },
      { ...ok, change: { k: [["connected", { evil: true }]] } },
      { ...ok, change: { s: 1, a: [0, 0, []] } },
      { ...ok, change: { s: "x".repeat(MAX_CO_DM_VIEW_BYTES) } },
    ]) expect(parseCoDmHostMessage(bad)).toBeNull();
    expect(parseCoDmHostMessage({ t: "codm-state", v, seq: 1, view: { campaign: "x", dmName: "y", you: "z", connected: [], game: { members: {}, rolls: [], maps: "not a list" } } })).toBeNull();
  });
});
