/**
 * Scene events (ADR 0010): what the DM plans to happen in a scene, and what sets it off. Each event does one thing —
 * read some narration to the table, show a handout, reveal a world page, put up a map, run a fight, bring a hidden
 * creature out, or play a sound — when the DM taps it, when another event has happened (straight away or some seconds
 * later), or when a party token comes within reach of a square. An event can be a secret: when it's set off, the DM
 * is asked for a check against a DC, and it happens only if the party finds it.
 *
 * Firing is pure: it returns the new campaign and what the DM's device must do itself (play a sound, set a timer for a
 * delayed event). Running a fight needs dice, so the caller passes it in.
 *
 * Events are the DM's plan: they never reach players or the display, only what they do does.
 */
import type { HostCampaign } from "./host.js";
import { activeMap, columns, saveToken, setActiveMap, setDoorLock, setDoorOpen } from "./map.js";
import { tokenCell } from "./grid.js";
import { setHandoutRevealed } from "./host.js";
import { setEntryRevealed } from "./world.js";
import { sayInChat } from "./chat.js";
import { CLOCK_MAX, describeClock } from "./clock.js";
import type { Scene } from "./scenes.js";

export const EVENT_KINDS = ["narrate", "handout", "entry", "map", "fight", "token", "door", "sound"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const EVENTS_PER_SCENE_MAX = 40;
export const EVENT_TEXT_MAX = 1000;
export const EVENT_TITLE_MAX = 80;
export const EVENT_DELAY_MAX = 3600;
export const EVENT_REACH_MAX = 12;

/** What an event does. */
export type EventDo =
  /** Read to the table: narration in the chat. */
  | { kind: "narrate"; text: string }
  | { kind: "handout"; handoutId: string }
  | { kind: "entry"; entryId: string }
  | { kind: "map"; mapId: string }
  | { kind: "fight"; encounterId: string }
  /** A hidden token on a map comes out where the party can see it. */
  | { kind: "token"; mapId: string; tokenId: string }
  /** A door on a map: opened (which unlocks it), closed, unlocked or locked. */
  | { kind: "door"; mapId: string; index: number; to: "open" | "close" | "unlock" | "lock" }
  /** One of the campaign's sounds, played on the DM's computer. */
  | { kind: "sound"; soundId: string };

/** What sets an event off. */
export type EventWhen =
  | { kind: "tap" }
  /** The scene begins. */
  | { kind: "start" }
  /** Another event of the scene has happened: at once, or this many seconds later. */
  | { kind: "after"; eventId: string; seconds: number }
  /** The game clock reaches this time (clock.ts): in minutes since day 1 began. */
  | { kind: "time"; minutes: number }
  /** A party token comes within `reach` squares of a square on a map (reach 0: onto it). */
  | { kind: "enter"; mapId: string; x: number; y: number; reach: number };

export interface SceneEvent {
  id: string;
  title: string;
  do: EventDo;
  when: EventWhen;
  /** A secret: the DM is asked for this check first, and it happens only if the party finds it. */
  check?: { what: string; dc: number };
  /** Set off: done, waiting for a check, or missed. Missing: still to come. */
  state?: "done" | "asking" | "missed";
}

/** What the DM's device must do after an event fires. */
export interface EventEffects {
  sounds: string[];
  /** Events to set off later: after this many seconds. */
  later: { sceneId: string; eventId: string; seconds: number }[];
  /** Events that fired, in order. */
  fired: SceneEvent[];
  /** Secrets now waiting on the DM's check. */
  asking: SceneEvent[];
}

const touch = (c: HostCampaign): HostCampaign => ({ ...c, updatedAt: new Date().toISOString() });
const withScene = (c: HostCampaign, sceneId: string, fn: (s: Scene) => Scene): HostCampaign => touch({ ...c, scenes: (c.scenes ?? []).map((s) => (s.id === sceneId ? fn(s) : s)) });
const setState = (c: HostCampaign, sceneId: string, eventId: string, state: SceneEvent["state"]): HostCampaign =>
  withScene(c, sceneId, (s) => ({ ...s, events: (s.events ?? []).map((e) => (e.id === eventId ? { ...e, ...(state ? { state } : {}), ...(state ? {} : { state: undefined }) } : e)) }));

/** A sentence for the DM: what an event does, by name. */
export function describeEvent(c: HostCampaign, e: SceneEvent): string {
  const d = e.do;
  switch (d.kind) {
    case "narrate": {
      // Without its last full stop: the sentence around it adds one.
      const t = d.text.replace(/[.!?]+$/, "");
      return `Read: ${t.length > 60 ? `${t.slice(0, 57)}…` : t}`;
    }
    case "handout":
      return `Show the handout ${(c.handouts ?? []).find((h) => h.id === d.handoutId)?.title ?? "(gone)"}`;
    case "entry":
      return `Reveal ${(c.world ?? []).find((w) => w.id === d.entryId)?.title ?? "(gone)"} in the journal`;
    case "map":
      return `Show the map ${(c.maps ?? []).find((m) => m.id === d.mapId)?.name ?? "(gone)"}`;
    case "fight":
      return `Run the fight ${(c.encounters ?? []).find((x) => x.id === d.encounterId)?.name ?? "(gone)"}`;
    case "token":
      return `Bring out ${(c.maps ?? []).find((m) => m.id === d.mapId)?.tokens.find((t) => t.id === d.tokenId)?.name ?? "(gone)"}`;
    case "door": {
      const m = (c.maps ?? []).find((x) => x.id === d.mapId);
      const where = m ? `the door ${(d.index % columns(m)) + 1} across, ${Math.floor(d.index / columns(m)) + 1} down on ${m.name}` : "a door (gone)";
      return `${{ open: "Open", close: "Close", unlock: "Unlock", lock: "Lock" }[d.to]} ${where}`;
    }
    case "sound":
      return `Play a sound`;
  }
}

/** A sentence for the DM: what sets it off. */
export function describeWhen(c: HostCampaign, scene: Scene, e: SceneEvent): string {
  const w = e.when;
  if (w.kind === "tap") return "When you tap it";
  if (w.kind === "start") return "When the scene begins";
  if (w.kind === "time") return `When the clock reaches ${describeClock(w.minutes)}`;
  if (w.kind === "after") {
    const before = (scene.events ?? []).find((x) => x.id === w.eventId)?.title ?? "(gone)";
    return w.seconds ? `${w.seconds >= 60 && w.seconds % 60 === 0 ? `${w.seconds / 60} min` : `${w.seconds} s`} after ${before}` : `Right after ${before}`;
  }
  const map = (c.maps ?? []).find((m) => m.id === w.mapId)?.name ?? "(gone)";
  return w.reach ? `When the party comes within ${w.reach * 5} ft of a spot on ${map}` : `When the party steps on a spot on ${map}`;
}

function apply(c: HostCampaign, d: EventDo, runFight: (c: HostCampaign, encounterId: string) => HostCampaign, newId: () => string, effects: EventEffects): HostCampaign {
  switch (d.kind) {
    case "narrate":
      return sayInChat(c, { kind: "dm" }, { text: d.text, desc: true }, newId) ?? c;
    case "handout":
      return (c.handouts ?? []).some((h) => h.id === d.handoutId) ? { ...c, ...setHandoutRevealed(c, d.handoutId, true) } : c;
    case "entry":
      return (c.world ?? []).some((w) => w.id === d.entryId) ? { ...c, ...setEntryRevealed(c, d.entryId, true) } : c;
    case "map":
      return (c.maps ?? []).some((m) => m.id === d.mapId) ? { ...c, ...setActiveMap(c, d.mapId) } : c;
    case "fight":
      return (c.encounters ?? []).some((x) => x.id === d.encounterId) && !c.combat ? runFight(c, d.encounterId) : c;
    case "token": {
      const t = (c.maps ?? []).find((m) => m.id === d.mapId)?.tokens.find((x) => x.id === d.tokenId);
      return t ? { ...c, ...saveToken(c, d.mapId, { ...t, hidden: false }) } : c;
    }
    case "door": {
      const m = (c.maps ?? []).find((x) => x.id === d.mapId);
      if (!m || !(m.doors ?? []).some((x) => x.index === d.index)) return c;
      const x = d.index % columns(m);
      const y = Math.floor(d.index / columns(m));
      if (d.to === "open" || d.to === "close") return { ...c, ...setDoorOpen(c, d.mapId, d.index, d.to === "open") };
      return { ...c, ...setDoorLock(c, d.mapId, x, y, d.to === "lock") };
    }
    case "sound":
      effects.sounds.push(d.soundId);
      return c;
  }
}

/**
 * Sets an event off. A secret not yet checked asks the DM for its check instead (`found` answers it). Events waiting
 * on this one follow: at once, or as a timer in `later`. Each event happens once; an event already done does nothing.
 */
export function fireEvent(
  c: HostCampaign,
  sceneId: string,
  eventId: string,
  ctx: { runFight: (c: HostCampaign, encounterId: string) => HostCampaign; newId: () => string; found?: boolean },
): { campaign: HostCampaign; effects: EventEffects } {
  const effects: EventEffects = { sounds: [], later: [], fired: [], asking: [] };
  let next = c;
  const queue: { id: string; found?: boolean }[] = [{ id: eventId, found: ctx.found }];
  for (let guard = 0; queue.length && guard < EVENTS_PER_SCENE_MAX * 2; guard++) {
    const { id, found } = queue.shift()!;
    const scene = (next.scenes ?? []).find((s) => s.id === sceneId);
    const e = scene?.events?.find((x) => x.id === id);
    if (!scene || !e || e.state === "done" || e.state === "missed") continue;
    if (e.check && found === undefined) {
      next = setState(next, sceneId, id, "asking");
      effects.asking.push(e);
      continue;
    }
    if (e.check && found === false) {
      next = setState(next, sceneId, id, "missed");
      continue;
    }
    next = apply(next, e.do, ctx.runFight, ctx.newId, effects);
    next = setState(next, sceneId, id, "done");
    effects.fired.push(e);
    for (const after of scene.events ?? [])
      if (after.when.kind === "after" && after.when.eventId === id && !after.state) {
        if (after.when.seconds > 0) effects.later.push({ sceneId, eventId: after.id, seconds: after.when.seconds });
        else queue.push({ id: after.id });
      }
  }
  return { campaign: next, effects };
}

/** Events of the scene being played set off by where the party's tokens are on the map in play. */
export function eventsEntered(c: HostCampaign): SceneEvent[] {
  const scene = (c.scenes ?? []).find((s) => s.id === c.currentSceneId);
  const map = activeMap(c);
  if (!scene || !map) return [];
  const party = map.tokens.filter((t) => t.memberId).map((t) => tokenCell(t));
  return (scene.events ?? []).filter((e) => {
    if (e.state || e.when.kind !== "enter" || e.when.mapId !== map.id) return false;
    const w = e.when;
    return party.some((p) => Math.max(Math.abs(p.x - w.x), Math.abs(p.y - w.y)) <= w.reach);
  });
}

/** Events of the scene being played whose time on the game clock has come. */
export function eventsDue(c: HostCampaign): SceneEvent[] {
  const scene = (c.scenes ?? []).find((s) => s.id === c.currentSceneId);
  const now = c.clock?.minutes;
  if (!scene || now === undefined) return [];
  return (scene.events ?? []).filter((e) => !e.state && e.when.kind === "time" && e.when.minutes <= now);
}

/** The scene's events that happen as it begins, not yet set off. */
export function startEvents(scene: Scene): SceneEvent[] {
  return (scene.events ?? []).filter((e) => e.when.kind === "start" && !e.state);
}

/** Starts the scene's events over: none done, none waiting. */
export function resetEvents(c: HostCampaign, sceneId: string): HostCampaign {
  return withScene(c, sceneId, (s) => ({ ...s, events: (s.events ?? []).map(({ state: _state, ...e }) => e) }));
}

// ---------- checking what arrives ----------

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const int = (x: unknown, lo: number, hi: number): x is number => Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi;

/** A scene's events as they arrive in a backup or from the editor, tidied; links to what's gone are kept, and do nothing. */
export function readEvents(raw: unknown): SceneEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: SceneEvent[] = [];
  for (const e of raw.slice(0, EVENTS_PER_SCENE_MAX)) {
    if (!isRecord(e) || !str(e.id, 64) || !isRecord(e.do) || !isRecord(e.when)) continue;
    const d = e.do;
    const ref = (k: string) => str(d[k], 64);
    let what: EventDo | null = null;
    if (d.kind === "narrate" && str(d.text, EVENT_TEXT_MAX)) what = { kind: "narrate", text: d.text.trim() };
    else if (d.kind === "handout" && ref("handoutId")) what = { kind: "handout", handoutId: d.handoutId as string };
    else if (d.kind === "entry" && ref("entryId")) what = { kind: "entry", entryId: d.entryId as string };
    else if (d.kind === "map" && ref("mapId")) what = { kind: "map", mapId: d.mapId as string };
    else if (d.kind === "fight" && ref("encounterId")) what = { kind: "fight", encounterId: d.encounterId as string };
    else if (d.kind === "token" && ref("mapId") && ref("tokenId")) what = { kind: "token", mapId: d.mapId as string, tokenId: d.tokenId as string };
    else if (d.kind === "sound" && ref("soundId")) what = { kind: "sound", soundId: d.soundId as string };
    else if (d.kind === "door" && ref("mapId") && int(d.index, 0, 1_000_000) && (d.to === "open" || d.to === "close" || d.to === "unlock" || d.to === "lock")) what = { kind: "door", mapId: d.mapId as string, index: d.index, to: d.to };
    const w = e.when;
    let when: EventWhen | null = null;
    if (w.kind === "tap") when = { kind: "tap" };
    else if (w.kind === "start") when = { kind: "start" };
    else if (w.kind === "time" && int(w.minutes, 0, CLOCK_MAX)) when = { kind: "time", minutes: w.minutes };
    else if (w.kind === "after" && str(w.eventId, 64) && int(w.seconds, 0, EVENT_DELAY_MAX)) when = { kind: "after", eventId: w.eventId, seconds: w.seconds };
    else if (w.kind === "enter" && str(w.mapId, 64) && int(w.x, 0, 1000) && int(w.y, 0, 1000) && int(w.reach, 0, EVENT_REACH_MAX)) when = { kind: "enter", mapId: w.mapId, x: w.x, y: w.y, reach: w.reach };
    if (!what || !when) continue;
    const check = isRecord(e.check) && str(e.check.what, 60) && int(e.check.dc, 1, 40) ? { what: e.check.what.trim(), dc: e.check.dc } : undefined;
    out.push({
      id: e.id,
      title: (typeof e.title === "string" && e.title.trim() ? e.title.trim() : "Event").slice(0, EVENT_TITLE_MAX),
      do: what,
      when,
      ...(check ? { check } : {}),
      ...(e.state === "done" || e.state === "asking" || e.state === "missed" ? { state: e.state } : {}),
    });
  }
  // An event waits only on another event of its scene, and never on itself.
  const ids = new Set(out.map((e) => e.id));
  return out.map((e) => (e.when.kind === "after" && (!ids.has(e.when.eventId) || e.when.eventId === e.id) ? { ...e, when: { kind: "tap" } } : e));
}
