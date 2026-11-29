/**
 * Conditions on creatures in a fight: adding and removing them, durations counted at the end of the creature's own
 * turn, the rule for Previous turn, what players and the display see, co-DM commands, the session log and backups.
 */
import { createCharacter, srdContent as content } from "@mimicbox/ruleset-dnd5e";
import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  addCombatant,
  conditionRoundsLeft,
  createCampaign,
  displayView,
  exportCampaign,
  handleCoDmMessage,
  handlePlayerMessage,
  importCampaign,
  inviteCoDm,
  logChanges,
  nextTurn,
  parseCoDmMessage,
  playerView,
  previousTurn,
  removeCreatureCondition,
  runningSession,
  setCreatureCondition,
  startCombat,
  startSession,
  updateCombatant,
  type HostCampaign,
} from "./index.js";

const v = PROTOCOL_VERSION;
let n = 0;
const newId = () => `id-${++n}`;

/** Wren (15), the goblin (12), a hidden cultist (10) and the ogre (5). */
function fight(): HostCampaign {
  let c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "r", key: "k" });
  c = handlePlayerMessage(c, "alice", { t: "hello", v, invite: "k", playerName: "Alice" }, content, newId).campaign;
  const wren = createCharacter(content, { name: "Wren", classId: "fighter", speciesId: "human", backgroundId: "soldier" });
  c = handlePlayerMessage(c, "alice", { t: "character", v, commandId: "c1", character: wren }, content, newId).campaign;
  c = startCombat(c, newId);
  c = handlePlayerMessage(c, "alice", { t: "initiative", v, commandId: "i1", total: 15 }, content, newId).campaign;
  c = addCombatant(c, { id: "goblin", name: "Goblin", initiative: 12, hidden: false, hp: { current: 7, max: 7 } });
  c = addCombatant(c, { id: "cultist", name: "Cultist", initiative: 10, hidden: true, hp: { current: 9, max: 9 } });
  return addCombatant(c, { id: "ogre", name: "Ogre", initiative: 5, hidden: false, hp: { current: 59, max: 59 } });
}

const who = (c: HostCampaign, id: string) => c.combat!.combatants.find((x) => x.id === id)!;
const names = (c: HostCampaign, id: string) => (who(c, id).conditions ?? []).map((x) => x.name);
const left = (c: HostCampaign, id: string, name: string) => conditionRoundsLeft(c.combat!, id, who(c, id).conditions!.find((x) => x.name === name)!);
const acting = (c: HostCampaign) => who(c, c.combat!.turnId!).name;
/** Steps forward until it is this combatant's turn. */
function until(c: HostCampaign, id: string): HostCampaign {
  for (let i = 0; i < 10 && c.combat!.turnId !== id; i++) c = nextTurn(c);
  return c;
}

describe("creature conditions", () => {
  it("are added, changed and removed, for creatures only and from the ruleset's list", () => {
    let c = fight();
    c = setCreatureCondition(c, "goblin", "Prone", null);
    c = setCreatureCondition(c, "goblin", "Restrained", 2);
    expect(who(c, "goblin").conditions).toEqual([
      { name: "Prone", endsRound: null },
      { name: "Restrained", endsRound: 2 },
    ]);
    // Setting it again changes its duration, without a second copy.
    c = setCreatureCondition(c, "goblin", "Prone", 3);
    expect(names(c, "goblin")).toEqual(["Prone", "Restrained"]);
    expect(left(c, "goblin", "Prone")).toBe(3);
    c = removeCreatureCondition(c, "goblin", "Prone");
    expect(names(c, "goblin")).toEqual(["Restrained"]);

    const wren = c.combat!.combatants.find((x) => x.memberId)!;
    for (const bad of [setCreatureCondition(c, wren.id, "Prone", null), setCreatureCondition(c, "goblin", "Sleepy", null), setCreatureCondition(c, "goblin", "Prone", 0), setCreatureCondition(c, "goblin", "Prone", 1.5), setCreatureCondition(c, "nobody", "Prone", null)]) {
      expect(bad).toBe(c);
    }
  });

  it("count down as the creature's own turn ends, and run out at the right turn", () => {
    // Before the fight's first turn: 1 round lasts until the end of the goblin's first turn.
    let c = setCreatureCondition(fight(), "goblin", "Prone", 1);
    c = setCreatureCondition(c, "goblin", "Restrained", 2);
    c = until(nextTurn(c), "goblin");
    expect([c.combat!.round, acting(c)]).toEqual([1, "Goblin"]);
    expect(left(c, "goblin", "Prone")).toBe(1);
    c = nextTurn(c); // the goblin's turn ends
    expect(names(c, "goblin")).toEqual(["Restrained"]);
    expect(left(c, "goblin", "Restrained")).toBe(1);
    // Other creatures' turns don't count.
    c = nextTurn(nextTurn(c));
    expect([c.combat!.round, acting(c)]).toEqual([2, "Wren"]);
    expect(names(c, "goblin")).toEqual(["Restrained"]);
    c = nextTurn(nextTurn(c));
    expect(names(c, "goblin")).toEqual([]);
  });

  it("set after the creature has acted this round still last a whole turn of its own", () => {
    let c = until(nextTurn(fight()), "ogre"); // the goblin already acted in round 1
    c = setCreatureCondition(c, "goblin", "Prone", 1);
    expect(left(c, "goblin", "Prone")).toBe(1);
    c = until(nextTurn(c), "goblin");
    expect(c.combat!.round).toBe(2);
    expect(names(c, "goblin")).toEqual(["Prone"]);
    c = nextTurn(c);
    expect(names(c, "goblin")).toEqual([]);
  });

  it("set during the creature's own turn end as that turn ends", () => {
    let c = until(nextTurn(fight()), "goblin");
    c = setCreatureCondition(c, "goblin", "Prone", 1);
    expect(names(nextTurn(c), "goblin")).toEqual([]);
  });

  it("previous turn shows the rounds left as they were, never counts a turn twice and never brings back an expired one", () => {
    let c = setCreatureCondition(fight(), "goblin", "Prone", 1);
    c = setCreatureCondition(c, "goblin", "Restrained", 2);
    c = until(nextTurn(c), "goblin");
    c = nextTurn(c); // Prone runs out, Restrained has 1 left
    expect(acting(c)).toBe("Cultist");
    c = previousTurn(c); // back to the goblin
    expect(acting(c)).toBe("Goblin");
    expect(names(c, "goblin")).toEqual(["Restrained"]); // not resurrected
    expect(left(c, "goblin", "Restrained")).toBe(2); // as it was on this turn
    c = nextTurn(c); // the same turn ends again: counted once, not twice
    expect(left(c, "goblin", "Restrained")).toBe(1);
    c = previousTurn(previousTurn(nextTurn(c)));
    c = until(nextTurn(c), "goblin");
    expect([c.combat!.round, names(c, "goblin")]).toEqual([2, ["Restrained"]]);
    expect(names(nextTurn(c), "goblin")).toEqual([]);
  });

  it("without a duration last until the DM removes them", () => {
    let c = setCreatureCondition(fight(), "ogre", "Frightened", null);
    for (let i = 0; i < 12; i++) c = nextTurn(c);
    expect(names(c, "ogre")).toEqual(["Frightened"]);
    expect(left(c, "ogre", "Frightened")).toBeNull();
  });
});

describe("what the table sees of creature conditions", () => {
  it("players and the display get a visible creature's condition names, never durations or hidden creatures", () => {
    let c = setCreatureCondition(fight(), "goblin", "Prone", 3);
    c = setCreatureCondition(c, "cultist", "Invisible", 5);
    const [, , , combatMsg] = playerView(c, new Set(["alice"]), content);
    const display = displayView(c, new Set(), content);
    for (const combat of [(combatMsg as { combat: unknown }).combat, display.combat]) {
      expect(combat).toMatchObject({ order: expect.arrayContaining([expect.objectContaining({ id: "goblin", conditions: ["Prone"] })]) });
      const text = JSON.stringify(combat);
      expect(text).not.toContain("Invisible");
      expect(text).not.toContain("cultist");
      expect(text).not.toContain("endsRound");
    }
    // Revealed, the cultist's conditions show too.
    c = updateCombatant(c, "cultist", { hidden: false });
    expect(displayView(c, new Set(), content).combat!.order.find((x) => x.id === "cultist")!.conditions).toEqual(["Invisible"]);
  });

  it("the session log notes a visible creature's condition running out, never a hidden one's, and the recap leaves it out", () => {
    let c = startSession(fight(), "s1", "2026-11-29T19:00:00.000Z");
    c = setCreatureCondition(c, "goblin", "Prone", 1);
    c = setCreatureCondition(c, "cultist", "Invisible", 1);
    c = setCreatureCondition(c, "ogre", "Restrained", null);
    const step = (x: HostCampaign, f: (y: HostCampaign) => HostCampaign) => logChanges(x, f(x), "2026-11-29T19:05:00.000Z");
    for (let i = 0; i < 5; i++) c = step(c, nextTurn);
    c = step(c, (x) => removeCreatureCondition(x, "ogre", "Restrained")); // by hand: not logged
    const lines = runningSession(c)!.events.map((e) => e.text);
    expect(lines).toContain("Goblin is no longer prone.");
    expect(lines.join("\n")).not.toMatch(/Cultist|invisible|restrained/i);
    expect(names(c, "cultist")).toEqual([]);
  });
});

describe("co-DM condition commands", () => {
  const withSam = () => {
    let c = inviteCoDm(fight(), "codm-room", "codm-key");
    return handleCoDmMessage(c, "sam", { t: "codm-hello", v, invite: "codm-key", name: "Sam" }, { content, newId, connected: new Set() }).campaign;
  };
  const send = (c: HostCampaign, command: unknown) => handleCoDmMessage(c, "sam", { t: "codm", v, commandId: newId(), command }, { content, newId, connected: new Set() });

  it("add, retime and remove a creature's condition", () => {
    let c = send(withSam(), { c: "condition", id: "goblin", condition: "Prone", on: true, rounds: 2 }).campaign;
    expect(who(c, "goblin").conditions).toEqual([{ name: "Prone", endsRound: 2 }]);
    c = send(c, { c: "condition", id: "goblin", condition: "Prone", on: true, rounds: null }).campaign;
    expect(who(c, "goblin").conditions).toEqual([{ name: "Prone", endsRound: null }]);
    c = send(c, { c: "condition", id: "goblin", condition: "Prone", on: false }).campaign;
    expect(names(c, "goblin")).toEqual([]);
  });

  it("refuse unknown conditions, bad durations and player characters", () => {
    for (const bad of [
      { c: "condition", id: "goblin", condition: "Sleepy", on: true, rounds: 1 },
      { c: "condition", id: "goblin", condition: "prone", on: true, rounds: 1 },
      { c: "condition", id: "goblin", condition: "Prone", on: true, rounds: 0 },
      { c: "condition", id: "goblin", condition: "Prone", on: true, rounds: 101 },
      { c: "condition", id: "goblin", condition: "Prone", on: true, rounds: 1.5 },
      { c: "condition", id: "goblin", condition: "Prone", on: true, rounds: "2" },
      { c: "condition", id: "goblin", condition: "Prone", on: true },
      { c: "condition", id: "goblin", condition: "Prone", on: "yes", rounds: 1 },
      { c: "condition", id: "bad id!", condition: "Prone", on: true, rounds: 1 },
    ]) {
      expect(parseCoDmMessage({ t: "codm", v, commandId: "x1", command: bad })).toBeNull();
    }
    const c = withSam();
    const wren = c.combat!.combatants.find((x) => x.memberId)!;
    expect(send(c, { c: "condition", id: wren.id, condition: "Prone", on: true, rounds: 1 }).changed).toBe(false);
    expect(send(c, { c: "condition", id: "nobody", condition: "Prone", on: true, rounds: 1 }).changed).toBe(false);
  });
});

describe("creature conditions in backups", () => {
  const fresh = { room: "r2", key: "k2" };
  it("travel with the fight, and unknown, repeated or broken ones are dropped", () => {
    let c = setCreatureCondition(fight(), "goblin", "Prone", 2);
    c = setCreatureCondition(c, "goblin", "Restrained", null);
    const round = importCampaign(JSON.parse(JSON.stringify(exportCampaign(c))), content, fresh).campaign;
    expect(round.combat!.combatants.map((x) => x.id)).toEqual(c.combat!.combatants.map((x) => x.id));
    expect(who(round, "goblin").conditions).toEqual([
      { name: "Prone", endsRound: 2 },
      { name: "Restrained", endsRound: null },
    ]);
    expect(who(round, "cultist").hidden).toBe(true);

    const file = JSON.parse(JSON.stringify(exportCampaign(c)));
    delete file.checksum; // edited below, like a hand-made file
    const goblin = file.campaign.combat.combatants.find((x: { id: string }) => x.id === "goblin");
    goblin.conditions = [{ name: "Prone", endsRound: 2 }, { name: "Prone", endsRound: null }, { name: "Sleepy", endsRound: null }, { name: "Stunned", endsRound: "soon" }, "Blinded", { name: "Poisoned", endsRound: null }];
    const wren = file.campaign.combat.combatants.find((x: { memberId: string | null }) => x.memberId);
    wren.conditions = [{ name: "Prone", endsRound: null }];
    const read = importCampaign(file, content, fresh).campaign;
    expect(who(read, "goblin").conditions).toEqual([
      { name: "Prone", endsRound: 2 },
      { name: "Poisoned", endsRound: null },
    ]);
    expect(who(read, wren.id).conditions).toBeUndefined();
  });

  it("drop a fight that can't be read", () => {
    const file = JSON.parse(JSON.stringify(exportCampaign(fight())));
    delete file.checksum;
    file.campaign.combat = { round: "two", combatants: [] };
    expect(importCampaign(file, content, fresh).campaign.combat).toBeNull();
  });
});
