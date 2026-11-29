/**
 * Bytes sent to a co-DM per change (ADR 0009), for the demo campaign in play and for the same campaign after a long
 * run of sessions and a large world. Before: the whole view after every change. Now: what changed. Printed, so
 * the numbers can be read off a test run, and checked against a generous bound.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { srdContent, type MonsterDef } from "@mimicbox/ruleset-dnd5e";
import {
  PROTOCOL_VERSION,
  addDmRoll,
  addLogNote,
  beginScene,
  coDmUpdate,
  coDmView,
  explore,
  handleCoDmMessage,
  handlePlayerMessage,
  inviteCoDm,
  logChanges,
  nextTurn,
  runEncounter,
  saveToken,
  saveWorldEntry,
  setCreatureCondition,
  setHandoutRevealed,
  setRevealed,
  startSession,
  updateCombatant,
  type CoDmSent,
  type HostCampaign,
} from "@mimicbox/table";
import { buildDemoCampaign } from "./campaign";

const monsters = JSON.parse(readFileSync(new URL("../../../../../packages/ruleset-dnd5e/content/srd-5.2.1/monsters.json", import.meta.url), "utf8")) as MonsterDef[];
let n = 0;
const newId = () => `m-${++n}`;
const v = PROTOCOL_VERSION;
const bytes = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;
const at = () => new Date().toISOString();

/** The demo, a session running, two players in, the first scene begun and its fight on, and Sam as co-DM. */
function inPlay(): HostCampaign {
  let c = buildDemoCampaign({ newId, room: "room", key: "key", monsters }).campaign;
  for (const [id, name] of [["ana", "Ana"], ["ben", "Ben"]] as const) c = handlePlayerMessage(c, id, { t: "hello", v, invite: "key", playerName: name }, srdContent, newId).campaign;
  c = startSession(c, newId(), at());
  c = beginScene(c, c.scenes![0]!.id);
  c = runEncounter(c, c.encounters![0]!.id, { initiative: (b) => 10 + b, hp: (g) => g.hp }, newId);
  c = inviteCoDm(c, "codm-room", "codm-key");
  return handleCoDmMessage(c, "sam", { t: "codm-hello", v, invite: "codm-key", name: "Sam", patches: true }, { content: srdContent, newId, connected: new Set() }).campaign;
}

/** The same, many sessions on: ten finished sessions with full logs, and a world of two hundred pages. */
function longRun(): HostCampaign {
  let c = inPlay();
  const old = Array.from({ length: 10 }, (_, s) => ({
    id: `old-${s}`,
    number: s + 1,
    startedAt: at(),
    endedAt: at(),
    recap: "The party went down to the docks and the tide came in. ".repeat(40),
    handoutId: null,
    events: Array.from({ length: 500 }, (_, i) => ({ at: at(), kind: "note", text: `Line ${i}: the party searched the warehouse and found another clue.` })),
  }));
  c = { ...c, sessions: [...old, ...(c.sessions ?? []).map((x) => ({ ...x, number: 11 }))] } as HostCampaign;
  for (let i = 0; i < 200; i++) {
    c = saveWorldEntry(c, { id: `page-${i}`, kind: "place", title: `Place ${i}`, parentId: null, revealed: false, blocks: [{ id: `page-${i}-b`, text: "A street of net-menders and smokehouses, quiet after dark. ".repeat(20), revealed: false }], questStatus: null });
  }
  return c;
}

/** Ten things that happen at the table, each as one change. */
function changes(c: HostCampaign): [string, (c: HostCampaign) => HostCampaign][] {
  const map = () => c.maps!.find((m) => m.id === c.activeMapId)!;
  const creature = () => c.combat!.combatants.find((x) => !x.memberId)!;
  return [
    ["token drag", (g) => {
      const t = map().tokens[0]!;
      return explore(saveToken(g, map().id, { ...t, x: t.x + 1 }), map().id);
    }],
    ["creature hit points", (g) => updateCombatant(g, creature().id, { hp: { current: Math.max(0, (creature().hp?.current ?? 5) - 3), max: creature().hp?.max ?? 5 } })],
    ["next turn", (g) => nextTurn(g)],
    ["condition", (g) => setCreatureCondition(g, creature().id, "Prone", 1)],
    ["show a handout", (g) => setHandoutRevealed(g, g.handouts![0]!.id, true)],
    ["secret roll", (g) => addDmRoll(g, { by: "Sam", characterName: "Co-DM", label: "Perception", expression: "1d20+2", total: 14, breakdown: "12 + 2", visibility: "dm" }, newId)],
    ["reveal squares", (g) => setRevealed(g, map().id, Array.from({ length: 20 }, (_, i) => ({ x: 2 + (i % 5), y: 2 + Math.floor(i / 5) })), true)],
    ["DM's note", (g) => addLogNote(g, "The bandits look to the warehouse door.", at())],
    ["edit a world page", (g) => saveWorldEntry(g, { ...g.world![0]!, title: `${g.world![0]!.title}.` })],
    ["token drag again", (g) => {
      const t = map().tokens[0]!;
      return explore(saveToken(g, map().id, { ...t, y: t.y + 1 }), map().id);
    }],
  ];
}

function measure(start: HostCampaign) {
  let c = start;
  let held: CoDmSent = coDmUpdate(null, coDmView(c, "sam", new Set(["ana", "ben"]))!, true).sent;
  const rows: { change: string; before: number; after: number }[] = [];
  for (const [name, fn] of changes(c)) {
    // As the studio does: every change is logged while a session runs (setCampaign).
    c = logChanges(c, fn(c), at());
    const view = coDmView(c, "sam", new Set(["ana", "ben"]))!;
    const { msg, sent } = coDmUpdate(held, view, true);
    held = sent;
    rows.push({ change: name, before: bytes({ t: "codm-state", v, view }), after: msg ? bytes(msg) : 0 });
  }
  return rows;
}

describe("bytes sent to a co-DM per change", () => {
  for (const [name, build] of [["the demo in play", inPlay], ["the demo after ten long sessions and 200 world pages", longRun]] as const) {
    it(`sends a small fraction of the whole view: ${name}`, () => {
      const rows = measure(build());
      const before = rows.reduce((s, r) => s + r.before, 0);
      const after = rows.reduce((s, r) => s + r.after, 0);
      console.log(`\nCo-DM bytes per change, ${name}\n${rows.map((r) => `  ${r.change.padEnd(22)} ${String(r.before).padStart(9)} → ${String(r.after).padStart(6)}`).join("\n")}\n  ${"average".padEnd(22)} ${String(Math.round(before / rows.length)).padStart(9)} → ${String(Math.round(after / rows.length)).padStart(6)}`);
      expect(rows.every((r) => r.after > 0)).toBe(true); // every change changed the view
      expect(after).toBeLessThan(before / 20);
    });
  }
});
