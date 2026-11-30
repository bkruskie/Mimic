/**
 * Changes between JSON values (patch.ts), and co-DMs sent only what changed (ADR 0009). The co-DM's view after
 * applying changes must always equal the whole view the host would send now: random campaigns check it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";
import {
  PROTOCOL_VERSION,
  addCombatant,
  addDmRoll,
  addLogNote,
  addMap,
  applyChange,
  applyCoDmUpdate,
  coDmAudience,
  coDmUpdate,
  coDmView,
  createCampaign,
  cycleDoor,
  diffJson,
  endCombat,
  endSession,
  explore,
  handleCoDmMessage,
  handlePlayerMessage,
  inviteCoDm,
  nextTurn,
  parseChange,
  parseCoDmHostMessage,
  parseCoDmMessage,
  placePin,
  removeCombatant,
  removeHandout,
  removeMap,
  removeWorldEntry,
  saveHandout,
  saveToken,
  saveWorldEntry,
  setActiveMap,
  setCreatureCondition,
  setHandoutRevealed,
  setRevealed,
  setTokenSight,
  saveScene,
  moveScene,
  startCombat,
  startSession,
  updateCombatant,
  ChangeError,
  type Change,
  type CoDmSent,
  type HostCampaign,
  type Json,
  type MapScene,
} from "./index.js";

// Campaigns built a millisecond apart differ in updatedAt, which made comparisons flaky: hold the clock still.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-29T12:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

const v = PROTOCOL_VERSION;

/** A small seeded random source, so a failure can be replayed. */
function random(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T,>(xs: readonly T[]): T | undefined => (xs.length ? xs[int(xs.length)] : undefined);
  return { next, int, pick };
}

function randomJson(r: ReturnType<typeof random>, depth = 0): Json {
  const roll = r.int(depth > 3 ? 4 : 8);
  if (roll === 0) return null;
  if (roll === 1) return r.next() < 0.5;
  if (roll === 2) return r.int(10);
  if (roll === 3) return r.pick(["a", "b", "c", "__proto__"])!;
  if (roll === 4) return Array.from({ length: r.int(5) }, () => randomJson(r, depth + 1));
  if (roll === 5) {
    // Lists of entries, sometimes with a repeated id so they aren't keyed.
    const ids = ["x", "y", "z", "w"];
    return Array.from({ length: r.int(4) }, () => ({ id: r.pick(ids)!, n: randomJson(r, depth + 1) }));
  }
  const o: Record<string, Json> = {};
  for (const k of ["p", "q", "id", "__proto__"]) if (r.next() < 0.5) Object.defineProperty(o, k, { value: randomJson(r, depth + 1), enumerable: true, writable: true, configurable: true });
  return o;
}

/** A value changed a little, keeping most of it: what a campaign change looks like. */
function nudge(r: ReturnType<typeof random>, x: Json, depth = 0): Json {
  if (r.next() < 0.15 || depth > 5) return randomJson(r, depth);
  if (Array.isArray(x)) {
    const out = x.map((y) => (r.next() < 0.3 ? nudge(r, y, depth + 1) : y));
    if (r.next() < 0.3 && out.length) out.splice(r.int(out.length), 1);
    if (r.next() < 0.3) out.splice(r.int(out.length + 1), 0, randomJson(r, depth + 1));
    if (r.next() < 0.2) out.reverse();
    return out;
  }
  if (x && typeof x === "object") {
    const out: Record<string, Json> = {};
    for (const [k, y] of Object.entries(x)) if (r.next() < 0.9) Object.defineProperty(out, k, { value: r.next() < 0.4 ? nudge(r, y, depth + 1) : y, enumerable: true, writable: true, configurable: true });
    if (r.next() < 0.3) out.extra = randomJson(r, depth + 1);
    return out;
  }
  return r.next() < 0.5 ? x : randomJson(r, depth);
}

/** Through the wire, as the co-DM's page receives it. */
const wire = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe("changes between JSON values", () => {
  it("turns any value into any other, through the wire, without touching the original", () => {
    const r = random(7);
    for (let i = 0; i < 5000; i++) {
      const a = randomJson(r);
      const b = r.next() < 0.7 ? nudge(r, a) : randomJson(r);
      const before = JSON.stringify(a);
      const change = diffJson(a, b);
      if (change === null) {
        expect(b).toEqual(a);
        continue;
      }
      const sent = wire(change);
      expect(parseChange(sent)).not.toBeNull();
      const got = applyChange(wire(a), sent);
      expect(got).toEqual(b);
      expect(JSON.stringify(a)).toBe(before);
    }
  });

  it("keeps a key named __proto__ as data, never as the object's prototype", () => {
    const a = JSON.parse('{"x":1}') as Json;
    const b = JSON.parse('{"x":1,"__proto__":{"polluted":true}}') as Json;
    const got = applyChange(a, wire(diffJson(a, b)!)) as Record<string, Json>;
    expect(Object.getPrototypeOf(got)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(got, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("sends a moved token as its new square, not the whole map", () => {
    const map = { id: "m", tokens: [{ id: "t1", x: 1, y: 1 }, { id: "t2", x: 4, y: 4 }], revealed: [1, 2, 3, 9] };
    const moved = { ...map, tokens: [map.tokens[0]!, { id: "t2", x: 5, y: 4 }], revealed: [1, 2, 3, 4, 9] };
    expect(diffJson([map], [moved])).toEqual({ e: { c: [["m", { k: [["tokens", { e: { c: [["t2", { k: [["x", { s: 5 }]] }]] } }], ["revealed", { a: [3, 0, [4]] }]] }]] } });
  });

  it("refuses a change that doesn't fit what it is applied to", () => {
    const bad: [Json, Change][] = [
      [[{ id: "a" }], { e: { r: ["b"] } }],
      [[{ id: "a" }], { e: { c: [["b", { s: 1 }]] } }],
      [[{ id: "a" }], { e: { n: [{ id: "a" }] } }],
      [[{ id: "a" }], { e: { c: [["a", { k: [["id", { s: "b" }]] }]], n: [{ id: "b" }] } }],
      [[{ id: "a" }, { id: "b" }], { e: { o: ["a"] } }],
      [[{ id: "a" }, { id: "b" }], { e: { o: ["a", "a"] } }],
      [[1, 2], { e: { r: ["a"] } }],
      [[1, 2], { a: [2, 1, []] }],
      [[1, 2], { a: [3, 0, []] }],
      [{ x: 1 }, { k: [["y", { k: [] }]] }],
      [{ x: 1 }, { k: [], d: ["y"] }],
      [5, { k: [["x", { s: 1 }]] }],
      ["list", { a: [0, 0, [1]] }],
    ];
    for (const [value, change] of bad) expect(() => applyChange(value, change), JSON.stringify(change)).toThrow(ChangeError);
  });

  it("reads only well-formed changes", () => {
    let deep: unknown = { s: 1 };
    for (let i = 0; i < 40; i++) deep = { k: [["x", deep]] };
    for (const x of [null, 1, "s", [], {}, { s: 1, k: [] }, { k: {} }, { k: [["x"]] }, { k: [[1, { s: 1 }]] }, { k: [], d: [1] }, { e: [] }, { e: { r: [1] } }, { e: { n: [{ name: "no id" }] } }, { e: { x: [] } }, { a: [0, 0] }, { a: [-1, 0, []] }, { a: [0.5, 0, []] }, { a: [0, 0, {}] }, deep]) {
      expect(parseChange(x), JSON.stringify(x)).toBeNull();
    }
    for (const x of [{ s: null }, { s: { any: ["thing"] } }, { k: [["x", { s: 1 }]], d: ["y"] }, { e: { r: ["a"], c: [["b", { s: 1 }]], n: [{ id: "c" }], o: ["b", "c"] } }, { a: [0, 2, [1]] }]) {
      expect(parseChange(x)).toEqual(x);
    }
  });
});

// ---------- the co-DM's view, through random campaigns ----------

let n = 0;
const newId = () => `id${++n}`;

function mapOf(id: string, cols: number, rows: number): MapScene {
  return {
    id,
    name: `Map ${id}`,
    width: cols * 50,
    height: rows * 50,
    grid: { size: 50, offsetX: 0, offsetY: 0 },
    revealed: [],
    tokens: [{ id: `${id}-ogre`, name: "Ogre", x: 1, y: 1, memberId: null, hidden: false, color: "#D9476B" }],
    walls: [cols * 2 + 2, cols * 2 + 3],
    doors: [{ index: cols * 2 + 4, open: false }],
    explore: { on: true, radius: 4 },
  };
}

function start(): HostCampaign {
  let c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "SECRET-room", key: "SECRET-player-key" });
  for (const [id, name] of [["alice", "Alice"], ["bob", "Bob"]]) c = handlePlayerMessage(c, id!, { t: "hello", v, invite: "SECRET-player-key", playerName: name }, content, newId).campaign;
  c = addMap(c, mapOf("docks", 30, 20));
  c = setActiveMap(c, "docks");
  c = saveToken(c, "docks", { id: "alice-token", name: "Alice", x: 3, y: 3, memberId: "alice", hidden: false, color: "#3F8FC9" });
  c = inviteCoDm(c, "SECRET-codm-room", "SECRET-codm-key");
  return c;
}

const hello = (c: HostCampaign, who: string, name: string) =>
  handleCoDmMessage(c, who, { t: "codm-hello", v, invite: "SECRET-codm-key", name, patches: true }, { content, newId, connected: new Set() }).campaign;

/** One random change a DM, a co-DM or the party could make during play or prep. */
function change(c: HostCampaign, r: ReturnType<typeof random>): HostCampaign {
  const maps = c.maps ?? [];
  const map = r.pick(maps);
  const fighters = c.combat?.combatants ?? [];
  switch (r.int(23)) {
    case 20: {
      // Scenes added and put in another order.
      const s = r.pick(c.scenes ?? []);
      if (s && r.next() < 0.6) return moveScene(c, s.id, r.next() < 0.5 ? -1 : 1);
      return saveScene(c, { id: newId(), title: `Scene ${r.int(9)}`, notes: "The tide comes in.", mapId: map?.id ?? null, encounterId: null, handoutIds: [], entryIds: [] });
    }
    case 21: {
      // A token's light and darkvision come and go (removed keys, not set to nothing).
      const t = map && r.pick(map.tokens);
      return map && t ? setTokenSight(c, map.id, t.id, { light: r.pick([0, 4]), darkvision: r.pick([0, 12]) }) : c;
    }
    case 0:
    case 1:
    case 2: {
      // A token moves on the map in play, and the party explores.
      const m = maps.find((x) => x.id === c.activeMapId) ?? map;
      const t = m && r.pick(m.tokens);
      if (!m || !t) return c;
      return explore(saveToken(c, m.id, { ...t, x: r.int(m.width / 50), y: r.int(m.height / 50) }), m.id);
    }
    case 3:
      return map ? setRevealed(c, map.id, Array.from({ length: r.int(30) }, () => ({ x: r.int(20), y: r.int(15) })), r.next() < 0.7) : c;
    case 4:
      return c.combat ? nextTurn(c) : startCombat(c, newId);
    case 5:
      return c.combat ? addCombatant(c, { id: newId(), name: r.pick(["Bandit", "Crab", "Tough"])!, initiative: r.int(20), hidden: r.next() < 0.3, hp: { current: 11, max: 11 } }) : c;
    case 6: {
      const f = r.pick(fighters);
      return f && !f.memberId ? updateCombatant(c, f.id, { hp: { current: r.int(12), max: 11 }, hidden: r.next() < 0.5 }) : c;
    }
    case 7: {
      const f = r.pick(fighters);
      return f && !f.memberId ? (r.next() < 0.5 ? removeCombatant(c, f.id) : setCreatureCondition(c, f.id, "Poisoned", r.next() < 0.5 ? null : 1 + r.int(3))) : c;
    }
    case 8:
      return c.combat && r.next() < 0.3 ? endCombat(c) : c;
    case 9: {
      const h = r.pick(c.handouts ?? []);
      if (h && r.next() < 0.3) return removeHandout(c, h.id);
      if (h && r.next() < 0.6) return setHandoutRevealed(c, h.id, !h.revealed);
      return saveHandout(c, { id: h && r.next() < 0.5 ? h.id : newId(), title: `Letter ${r.int(100)}`, body: "Meet me at the bell. ".repeat(r.int(20)), imageId: null });
    }
    case 10:
    case 11: {
      const e = r.pick(c.world ?? []);
      if (e && r.next() < 0.2) return removeWorldEntry(c, e.id);
      const id = e && r.next() < 0.6 ? e.id : newId();
      return saveWorldEntry(c, { id, kind: "person", title: `Person ${r.int(50)}`, parentId: r.pick(c.world ?? [])?.id ?? null, revealed: r.next() < 0.5, blocks: [{ id: `${id}-b`, text: "SECRET villain's plan. ".repeat(r.int(30)), revealed: false }], questStatus: null });
    }
    case 12: {
      const id = newId();
      return addMap(c, mapOf(id, 10 + r.int(30), 10 + r.int(20)));
    }
    case 13:
      return map && maps.length > 1 ? removeMap(c, map.id) : c;
    case 14:
      return map ? setActiveMap(c, r.next() < 0.2 ? null : map.id) : c;
    case 15:
      return map ? placePin(c, map.id, { id: newId(), x: r.int(10), y: r.int(10), label: "Trap", layer: r.next() < 0.5 ? "dm" : "players" }) : c;
    case 16:
      return map && map.doors?.[0] ? cycleDoor(c, map.id, map.doors[0].index % (map.width / 50), Math.floor(map.doors[0].index / (map.width / 50))) : c;
    case 17:
      return addDmRoll(c, { by: "the DM", characterName: "DM", label: "Stealth", expression: "1d20+3", total: r.int(24), breakdown: "12 + 3", visibility: r.next() < 0.5 ? "dm" : "public" }, newId);
    case 18: {
      const running = (c.sessions ?? []).find((s) => s.endedAt === null);
      if (!running) return startSession(c, newId(), new Date().toISOString());
      return r.next() < 0.1 ? endSession(c, new Date().toISOString()) : addLogNote(c, `Note ${r.int(1000)}`, new Date().toISOString());
    }
    default: {
      // The party's sheets change: a member's hit points.
      const id = r.pick(Object.keys(c.members))!;
      const m = c.members[id]!;
      return m.character ? { ...c, members: { ...c.members, [id]: { ...m, character: { ...m.character, hp: { ...(m.character as { hp?: object }).hp, current: r.int(30) } } as typeof m.character } } } : c;
    }
  }
}

describe("co-DMs sent only what changed", () => {
  it("always leaves the co-DM holding exactly the whole view, through random play, drops, and leaving and rejoining", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = random(seed);
      let c = hello(hello(start(), "sam", "Sam"), "kim", "Kim");
      const players = new Set(["alice", "bob"]);
      // The host's memory of what each co-DM holds, and each co-DM page's own.
      const hostHolds = new Map<string, CoDmSent>();
      const page = new Map<string, CoDmSent | null>([["sam", null], ["kim", null]]);
      const here = new Set(["sam", "kim"]);
      let patches = 0;
      let wholes = 0;
      let resyncs = 0;
      let checks = 0;

      const deliver = (id: string, raw: unknown, drop: boolean) => {
        const m = parseCoDmHostMessage(wire(raw));
        expect(m).not.toBeNull();
        if (m!.t === "codm-patch") patches++;
        else wholes++;
        if (drop) return;
        const next = applyCoDmUpdate(page.get(id) ?? null, m as Parameters<typeof applyCoDmUpdate>[1]);
        if (next) return void page.set(id, next);
        // The page asks for the whole view; the host forgets what it sent and sends it.
        resyncs++;
        expect(parseCoDmMessage({ t: "codm-resync", v })).toEqual({ t: "codm-resync", v });
        hostHolds.delete(id);
        sync(id, false);
      };
      const sync = (only?: string, drops = true) => {
        for (const id of coDmAudience(c, here)) {
          if (only && id !== only) continue;
          const view = coDmView(c, id, players)!;
          const { msg, sent } = coDmUpdate(hostHolds.get(id) ?? null, view, true);
          hostHolds.set(id, sent);
          if (msg) deliver(id, msg, drops && r.next() < 0.03);
        }
      };
      const check = () => {
        for (const id of coDmAudience(c, here)) {
          const held = page.get(id);
          // After a dropped message the page may be behind until the next one arrives; it is never wrong after one.
          if (held && hostHolds.get(id)?.seq === held.seq) {
            expect(held.view).toEqual(wire(coDmView(c, id, players)));
            checks++;
          }
        }
      };

      sync();
      for (let step = 0; step < 600; step++) {
        const roll = r.next();
        if (roll < 0.04) {
          // A co-DM leaves, or comes back (a reload says hello again): both sides start again.
          const id = r.pick(["sam", "kim"])!;
          hostHolds.delete(id);
          if (here.has(id)) here.delete(id);
          else {
            here.add(id);
            page.set(id, r.next() < 0.5 ? null : page.get(id) ?? null); // a reload holds nothing; a reconnect keeps what it had
            c = hello(c, id, id === "sam" ? "Sam" : "Kim");
          }
        } else if (roll < 0.06) {
          players.has("bob") ? players.delete("bob") : players.add("bob");
        } else c = change(c, r);
        sync();
        check();
      }
      // A last message always arrives: every co-DM ends holding the whole view.
      c = addDmRoll(c, { by: "the DM", characterName: "DM", label: "Last", expression: "1d4", total: 1, breakdown: "1", visibility: "dm" }, newId);
      sync(undefined, false);
      for (const id of coDmAudience(c, here)) expect(page.get(id)!.view).toEqual(wire(coDmView(c, id, players)));
      expect(patches).toBeGreaterThan(wholes);
      expect(resyncs).toBeGreaterThan(0);
      expect(checks).toBeGreaterThan(300);
    }
  }, 30_000); // 3,000 random changes: about 1.5 s here, slower on a busy machine

  it("sends the whole view first, then only changes, and nothing when nothing changed", () => {
    const c = hello(start(), "sam", "Sam");
    const view = coDmView(c, "sam", new Set())!;
    const first = coDmUpdate(null, view, true);
    expect(first.msg).toMatchObject({ t: "codm-state", seq: 1 });
    expect(coDmUpdate(first.sent, view, true).msg).toBeNull();
    const moved = coDmView(saveToken(c, "docks", { ...c.maps![0]!.tokens[0]!, x: 7 }), "sam", new Set())!;
    const next = coDmUpdate(first.sent, moved, true);
    expect(next.msg).toMatchObject({ t: "codm-patch", seq: 2 });
    expect(JSON.stringify(next.msg).length).toBeLessThan(JSON.stringify(first.msg).length / 4);
    // A page that doesn't say it applies changes always gets the whole view.
    expect(coDmUpdate(first.sent, moved, false).msg).toMatchObject({ t: "codm-state", seq: 2 });
  });

  it("asks for the whole view when a change is missing, out of order or doesn't fit", () => {
    const c = hello(start(), "sam", "Sam");
    const a = coDmUpdate(null, coDmView(c, "sam", new Set())!, true);
    const page = applyCoDmUpdate(null, a.msg as never)!;
    const c2 = saveToken(c, "docks", { ...c.maps![0]!.tokens[0]!, x: 7 });
    const b = coDmUpdate(a.sent, coDmView(c2, "sam", new Set())!, true);
    // Made once, so its updatedAt is the same in both places it is used below.
    const c3 = saveToken(c2, "docks", { ...c.maps![0]!.tokens[0]!, x: 9 });
    const d = coDmUpdate(b.sent, coDmView(c3, "sam", new Set())!, true);
    expect(applyCoDmUpdate(null, b.msg as never)).toBeNull(); // nothing to apply it to
    expect(applyCoDmUpdate(page, d.msg as never)).toBeNull(); // one missing
    expect(applyCoDmUpdate(applyCoDmUpdate(page, b.msg as never), b.msg as never)).toBeNull(); // applied twice
    expect(applyCoDmUpdate(page, { t: "codm-patch", v, seq: 2, change: { k: [["game", { a: [0, 0, []] }]] } })).toBeNull(); // doesn't fit
    expect(applyCoDmUpdate(page, { t: "codm-patch", v, seq: 2, change: { k: [["game", { k: [["rolls", { s: "not a list" }]] }]] } })).toBeNull(); // makes a view that isn't one
    expect(applyCoDmUpdate(applyCoDmUpdate(page, b.msg as never), d.msg as never)!.view).toEqual(wire(coDmView(c3, "sam", new Set())));
  });
});
