/**
 * What changed between two JSON values, and applying that change (ADR 0009: a co-DM is sent only what changed).
 * Both sides work on JSON as it travels: objects, arrays, strings, numbers, booleans and null, never undefined.
 *
 * A change is one of:
 * - `{ s: value }`: replaced whole;
 * - `{ k: [[key, change], …], d: [key, …] }`: an object, with the keys that changed or were added, and those removed;
 * - `{ e: { r, c, n, o } }`: a list of entries with unique string ids (maps, tokens, combatants, handouts…): ids
 *   removed, entries changed (by id), new entries appended, and the order of ids when it isn't the natural one;
 * - `{ a: [at, count, items] }`: any other list, with `count` items at `at` replaced by `items`.
 *
 * Applying a change that doesn't fit what it is applied to throws: the receiver then asks for the whole value.
 */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };
type Entry = JsonObject & { id: string };

export type Change =
  | { s: Json }
  | { k: [string, Change][]; d?: string[] }
  | { e: { r?: string[]; c?: [string, Change][]; n?: Entry[]; o?: string[] } }
  | { a: [number, number, Json[]] };

/** Deepest change accepted from another device. The co-DM's view is far shallower. */
export const MAX_CHANGE_DEPTH = 32;

export class ChangeError extends Error {}

const isObject = (x: unknown): x is JsonObject => typeof x === "object" && x !== null && !Array.isArray(x);
const own = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);
/** Sets a key as plain data: a key named `__proto__` stays an ordinary key, as JSON.parse makes it. */
const put = (o: JsonObject, key: string, value: Json) => Object.defineProperty(o, key, { value, writable: true, enumerable: true, configurable: true });

/** The ids of a list whose items are all objects with a unique string id, otherwise null. */
function idsOf(list: readonly Json[]): string[] | null {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const x of list) {
    if (!isObject(x) || typeof x.id !== "string" || seen.has(x.id)) return null;
    seen.add(x.id);
    ids.push(x.id);
  }
  return ids;
}

/** Whether two JSON values are the same. */
export function sameJson(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameJson(x, b[i]!));
  if (!isObject(a) || !isObject(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => own(b, k) && sameJson(a[k]!, b[k]!));
}

/** The change that turns `a` into `b`, or null when they are the same. */
export function diffJson(a: Json, b: Json): Change | null {
  if (a === b) return null;
  if (isObject(a) && isObject(b)) {
    const k: [string, Change][] = [];
    for (const key of Object.keys(b)) {
      if (!own(a, key)) k.push([key, { s: b[key]! }]);
      else {
        const c = diffJson(a[key]!, b[key]!);
        if (c) k.push([key, c]);
      }
    }
    const d = Object.keys(a).filter((key) => !own(b, key));
    if (!k.length && !d.length) return null;
    return d.length ? { k, d } : { k };
  }
  if (Array.isArray(a) && Array.isArray(b)) return diffList(a, b);
  return { s: b };
}

function diffList(a: Json[], b: Json[]): Change | null {
  const ia = idsOf(a);
  const ib = ia && idsOf(b);
  if (ia && ib && a.length && b.length) {
    const before = new Map((a as Entry[]).map((x) => [x.id, x]));
    const after = new Set(ib);
    const r = ia.filter((id) => !after.has(id));
    const c: [string, Change][] = [];
    const n: Entry[] = [];
    for (const x of b as Entry[]) {
      const old = before.get(x.id);
      if (!old) n.push(x);
      else {
        const change = diffJson(old, x);
        if (change) c.push([x.id, change]);
      }
    }
    const natural = [...ia.filter((id) => after.has(id)), ...n.map((x) => x.id)];
    const reordered = natural.some((id, i) => id !== ib[i]);
    if (!r.length && !c.length && !n.length && !reordered) return null;
    return { e: { ...(r.length ? { r } : {}), ...(c.length ? { c } : {}), ...(n.length ? { n } : {}), ...(reordered ? { o: ib } : {}) } };
  }
  let start = 0;
  while (start < a.length && start < b.length && sameJson(a[start]!, b[start]!)) start++;
  if (start === a.length && start === b.length) return null;
  let end = 0;
  while (end < a.length - start && end < b.length - start && sameJson(a[a.length - 1 - end]!, b[b.length - 1 - end]!)) end++;
  return { a: [start, a.length - start - end, b.slice(start, b.length - end)] };
}

/** `value` with `change` applied, as a new value: `value` itself is never modified. Throws ChangeError if it doesn't fit. */
export function applyChange(value: Json, change: Change): Json {
  const fail = (why: string): never => {
    throw new ChangeError(why);
  };
  if ("s" in change) return change.s;
  if ("k" in change) {
    if (!isObject(value)) return fail("not an object");
    const out: JsonObject = { ...value };
    for (const [key, c] of change.k) put(out, key, own(value, key) ? applyChange(value[key]!, c) : "s" in c ? c.s : fail(`no ${key}`));
    for (const key of change.d ?? []) {
      if (!own(out, key)) fail(`no ${key}`);
      delete out[key];
    }
    return out;
  }
  if ("e" in change) {
    if (!Array.isArray(value) || !idsOf(value)) return fail("not a list of entries");
    const { r = [], c = [], n = [], o } = change.e;
    const gone = new Set(r);
    if (gone.size !== r.length || r.some((id) => !(value as Entry[]).some((x) => x.id === id))) fail("removes an entry that isn't there");
    const list = (value as Entry[]).filter((x) => !gone.has(x.id)) as Json[];
    const at = new Map(list.map((x, i) => [(x as Entry).id, i]));
    for (const [id, ch] of c) {
      const i = at.get(id);
      if (i === undefined) fail(`no entry ${id}`);
      list[i!] = applyChange(list[i!]!, ch);
    }
    list.push(...n);
    // Each changed entry keeps its id, and every id is still unique.
    if (!idsOf(list) || c.some(([id]) => (list[at.get(id)!] as Entry).id !== id)) fail("entries no longer have unique ids");
    if (!o) return list;
    const byId = new Map(list.map((x) => [(x as Entry).id, x]));
    if (o.length !== list.length || new Set(o).size !== o.length || o.some((id) => !byId.has(id))) fail("the order doesn't match the entries");
    return o.map((id) => byId.get(id)!);
  }
  const [at, count, items] = change.a;
  if (!Array.isArray(value) || at > value.length || at + count > value.length) return fail("outside the list");
  return [...value.slice(0, at), ...items, ...value.slice(at + count)];
}

const str = (x: unknown): x is string => typeof x === "string";
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every(str);
const index = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= Number.MAX_SAFE_INTEGER;
const hasOnly = (x: Record<string, unknown>, keys: readonly string[]) => Object.keys(x).every((k) => keys.includes(k));

/** Returns `raw` if it is a well-formed change no deeper than MAX_CHANGE_DEPTH, otherwise null. */
export function parseChange(raw: unknown, depth = 0): Change | null {
  if (!isObject(raw) || depth > MAX_CHANGE_DEPTH) return null;
  const pairs = (x: unknown) => Array.isArray(x) && x.every((p) => Array.isArray(p) && p.length === 2 && str(p[0]) && parseChange(p[1], depth + 1) !== null);
  if (own(raw, "s")) return hasOnly(raw, ["s"]) ? (raw as Change) : null;
  if (own(raw, "k")) return hasOnly(raw, ["k", "d"]) && pairs(raw.k) && (raw.d === undefined || strings(raw.d)) ? (raw as Change) : null;
  if (own(raw, "e")) {
    const e = raw.e;
    if (!isObject(e) || !hasOnly(e, ["r", "c", "n", "o"])) return null;
    if (e.r !== undefined && !strings(e.r)) return null;
    if (e.c !== undefined && !pairs(e.c)) return null;
    if (e.n !== undefined && !(Array.isArray(e.n) && e.n.every((x) => isObject(x) && str(x.id)))) return null;
    if (e.o !== undefined && !strings(e.o)) return null;
    return hasOnly(raw, ["e"]) ? (raw as Change) : null;
  }
  if (own(raw, "a")) {
    const a = raw.a;
    return hasOnly(raw, ["a"]) && Array.isArray(a) && a.length === 3 && index(a[0]) && index(a[1]) && Array.isArray(a[2]) ? (raw as Change) : null;
  }
  return null;
}
