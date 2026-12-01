/**
 * Scenes: the DM's plan for the game, in order. A scene gathers what the DM needs at that point (notes, the map
 * to show, the fight to run, handouts to give and world pages to reveal) so in play it is one tap away instead of
 * scattered across tabs. Beginning a scene shows its map; everything else stays the DM's choice to reveal.
 *
 * Adventures group scenes: a title, a short summary and the scenes in it, in order. A campaign can hold several;
 * the one being played is the adventure of the scene being played. Scenes in no adventure work as they always
 * have, and campaigns saved before adventures have none.
 *
 * The plan is stored in play order: each adventure's scenes in the adventures' order, then the scenes in no
 * adventure. Every change here keeps it that way, so the order on screen and the order played are the same.
 *
 * Scenes and adventures are DM-only: they never reach players or the display.
 */
import type { HostCampaign } from "./host.js";
import { readEvents, type SceneEvent } from "./events.js";

export interface Scene {
  id: string;
  title: string;
  /** The DM's notes, Markdown. */
  notes: string;
  mapId: string | null;
  encounterId: string | null;
  handoutIds: string[];
  entryIds: string[];
  done: boolean;
  /** The adventure it belongs to. Missing or null: in no adventure. */
  adventureId?: string | null;
  /** What the DM plans to happen, and what sets it off (events.ts). Missing on scenes saved before events. */
  events?: SceneEvent[];
}

export interface Adventure {
  id: string;
  title: string;
  /** A line or two for the DM: what it's about, how it might end. */
  summary: string;
}

/** A scene as the DM edits it. Leaving out its adventure keeps the one it has. */
export type SceneDraft = Omit<Scene, "done" | "adventureId"> & { adventureId?: string | null };

export const SCENE_TITLE_MAX = 80;
export const SCENE_NOTES_MAX = 8000;
/** Each scene links at most this many handouts and world pages. */
export const SCENE_LINKS_MAX = 20;
export const ADVENTURE_TITLE_MAX = 80;
export const ADVENTURE_SUMMARY_MAX = 1000;

const scenesOf = (c: HostCampaign): Scene[] => c.scenes ?? [];
const adventuresOf = (c: HostCampaign): Adventure[] => c.adventures ?? [];
const groupOf = (s: Scene): string | null => s.adventureId ?? null;
const touch = (c: HostCampaign): HostCampaign => ({ ...c, updatedAt: new Date().toISOString() });

/** Scenes in play order: by adventure, in the adventures' order, then those in none. Stable within each. */
export function inPlanOrder(scenes: Scene[], adventures: readonly Adventure[]): Scene[] {
  const rank = new Map(adventures.map((a, i) => [a.id, i]));
  const at = (s: Scene) => rank.get(groupOf(s) ?? "") ?? adventures.length;
  return scenes.map((s, i) => ({ s, i })).sort((a, b) => at(a.s) - at(b.s) || a.i - b.i).map((x) => x.s);
}
/** The campaign with its scenes put back in plan order, and links to adventures that are gone dropped. */
function ordered(c: HostCampaign, scenes: Scene[], adventures: Adventure[] = adventuresOf(c)): HostCampaign {
  const known = new Set(adventures.map((a) => a.id));
  const linked = scenes.map((s) => (groupOf(s) && !known.has(groupOf(s)!) ? { ...s, adventureId: null } : s));
  return touch({ ...c, ...(adventures.length || c.adventures ? { adventures } : {}), scenes: inPlanOrder(linked, adventures) });
}
const unique = (ids: string[]) => [...new Set(ids)].slice(0, SCENE_LINKS_MAX);

function clean(s: Omit<Scene, "done"> & { done?: boolean }): Scene {
  return {
    ...(s.adventureId ? { adventureId: s.adventureId } : {}),
    id: s.id,
    title: s.title.trim().slice(0, SCENE_TITLE_MAX) || "Scene",
    notes: s.notes.slice(0, SCENE_NOTES_MAX),
    mapId: s.mapId,
    encounterId: s.encounterId,
    handoutIds: unique(s.handoutIds),
    entryIds: unique(s.entryIds),
    done: s.done === true,
    ...(s.events?.length ? { events: readEvents(s.events) } : {}),
  };
}

/**
 * Adds a scene at the end of its adventure (or of the scenes in none), or updates one in place, keeping whether it
 * is done. A scene moved to another adventure goes to the end of that adventure.
 */
export function saveScene(c: HostCampaign, s: SceneDraft): HostCampaign {
  const list = scenesOf(c);
  const old = list.find((x) => x.id === s.id);
  const adventureId = s.adventureId === undefined ? (old?.adventureId ?? null) : s.adventureId;
  // A draft without events keeps the scene's own: the scene form edits the rest.
  const next = clean({ ...s, adventureId, done: old?.done ?? false, events: s.events ?? old?.events });
  const moved = !old || (old.adventureId ?? null) !== (next.adventureId ?? null);
  return ordered(c, moved ? [...list.filter((x) => x.id !== s.id), next] : list.map((x) => (x.id === s.id ? next : x)));
}

/** Puts a scene at the end of an adventure, or of the scenes in none (null). */
export function setSceneAdventure(c: HostCampaign, sceneId: string, adventureId: string | null): HostCampaign {
  const scene = scenesOf(c).find((s) => s.id === sceneId);
  if (!scene || (adventureId && !adventuresOf(c).some((a) => a.id === adventureId))) return c;
  return saveScene(c, { ...scene, adventureId });
}

export function removeScene(c: HostCampaign, id: string): HostCampaign {
  return touch({ ...c, scenes: scenesOf(c).filter((s) => s.id !== id), currentSceneId: c.currentSceneId === id ? null : c.currentSceneId ?? null });
}

/** Moves a scene earlier (-1) or later (+1) within its adventure (or within the scenes in none). */
export function moveScene(c: HostCampaign, id: string, by: -1 | 1): HostCampaign {
  const list = [...scenesOf(c)];
  const i = list.findIndex((s) => s.id === id);
  if (i < 0) return c;
  let j = i + by;
  while (j >= 0 && j < list.length && groupOf(list[j]!) !== groupOf(list[i]!)) j += by;
  if (j < 0 || j >= list.length) return c;
  [list[i], list[j]] = [list[j]!, list[i]!];
  return ordered(c, list);
}

/** Adds an adventure after the others, or renames one. */
export function saveAdventure(c: HostCampaign, a: Adventure): HostCampaign {
  const next: Adventure = { id: a.id, title: a.title.trim().slice(0, ADVENTURE_TITLE_MAX) || "Adventure", summary: a.summary.trim().slice(0, ADVENTURE_SUMMARY_MAX) };
  const list = adventuresOf(c);
  return ordered(c, scenesOf(c), list.some((x) => x.id === a.id) ? list.map((x) => (x.id === a.id ? next : x)) : [...list, next]);
}

/** Removes an adventure. Its scenes stay, in their order, after the scenes already in no adventure. */
export function removeAdventure(c: HostCampaign, id: string): HostCampaign {
  if (!adventuresOf(c).some((a) => a.id === id)) return c;
  const list = scenesOf(c);
  const freed = list.filter((s) => groupOf(s) === id).map((s) => ({ ...s, adventureId: null }));
  return ordered(c, [...list.filter((s) => groupOf(s) !== id), ...freed], adventuresOf(c).filter((a) => a.id !== id));
}

/** Moves an adventure, with its scenes, earlier (-1) or later (+1). */
export function moveAdventure(c: HostCampaign, id: string, by: -1 | 1): HostCampaign {
  const list = [...adventuresOf(c)];
  const i = list.findIndex((a) => a.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return c;
  [list[i], list[j]] = [list[j]!, list[i]!];
  return ordered(c, scenesOf(c), list);
}

/** An adventure's scenes in order, or the scenes in no adventure (null). */
export function adventureScenes(c: HostCampaign, adventureId: string | null): Scene[] {
  return scenesOf(c).filter((s) => groupOf(s) === adventureId);
}

/** The adventure a scene belongs to, if any. */
export function sceneAdventure(c: HostCampaign, scene: Scene): Adventure | null {
  return adventuresOf(c).find((a) => a.id === scene.adventureId) ?? null;
}

export function setSceneDone(c: HostCampaign, id: string, done: boolean): HostCampaign {
  return touch({
    ...c,
    scenes: scenesOf(c).map((s) => (s.id === id ? { ...s, done } : s)),
    currentSceneId: done && c.currentSceneId === id ? null : c.currentSceneId ?? null,
  });
}

/** The scene being played, if any. */
export function currentScene(c: HostCampaign): Scene | null {
  return scenesOf(c).find((s) => s.id === c.currentSceneId) ?? null;
}

/** The adventure being played: the one the scene being played belongs to. */
export function currentAdventure(c: HostCampaign): Adventure | null {
  const scene = currentScene(c);
  return scene ? sceneAdventure(c, scene) : null;
}

/**
 * The scene to play next. While a scene is being played: the first scene not yet played in the same adventure (or
 * among the scenes in none), so the plan never wanders into another adventure by itself. With none being played:
 * the first scene not yet played in the whole plan.
 */
export function nextScene(c: HostCampaign): Scene | null {
  const scene = currentScene(c);
  return scenesOf(c).find((s) => !s.done && s.id !== c.currentSceneId && (!scene || groupOf(s) === groupOf(scene))) ?? null;
}

/**
 * The adventure just finished: with no scene being played, the last adventure before the next scene's whose scenes
 * have all been played, as long as the next scene's own adventure hasn't begun. Null while a scene is being played.
 */
export function finishedAdventure(c: HostCampaign): Adventure | null {
  if (currentScene(c)) return null;
  const next = nextScene(c);
  // Only right after an adventure ends: once the next one has begun, there is nothing to say.
  if (next && scenesOf(c).some((s) => s.done && groupOf(s) === groupOf(next))) return null;
  const list = adventuresOf(c);
  const end = next ? list.findIndex((a) => a.id === groupOf(next)) : list.length;
  const before = list.slice(0, end < 0 ? list.length : end);
  return [...before].reverse().find((a) => {
    const in_ = adventureScenes(c, a.id);
    return in_.length > 0 && in_.every((s) => s.done);
  }) ?? null;
}

/**
 * Plays a scene: the scene before it is marked done, and its map, if it has one that still exists, is shown to the
 * party. Its handouts, pages and fight wait for the DM.
 */
export function beginScene(c: HostCampaign, id: string): HostCampaign {
  const scene = scenesOf(c).find((s) => s.id === id);
  if (!scene) return c;
  const scenes = scenesOf(c).map((s) => (s.id === id ? { ...s, done: false } : s.id === c.currentSceneId ? { ...s, done: true } : s));
  const showMap = scene.mapId && (c.maps ?? []).some((m) => m.id === scene.mapId);
  return touch({ ...c, scenes, currentSceneId: id, ...(showMap ? { activeMapId: scene.mapId } : {}) });
}

const rec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Adventures from a backup file, in order. Entries without an id or a title, and repeated ids, are dropped. */
export function readAdventures(raw: unknown): Adventure[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.filter(rec).flatMap((a) => {
    if (typeof a.id !== "string" || !a.id || typeof a.title !== "string" || seen.has(a.id)) return [];
    seen.add(a.id);
    return [{ id: a.id, title: a.title.trim().slice(0, ADVENTURE_TITLE_MAX) || "Adventure", summary: typeof a.summary === "string" ? a.summary.trim().slice(0, ADVENTURE_SUMMARY_MAX) : "" }];
  });
}

/**
 * Scenes from a backup file, in plan order. Links to things the file doesn't hold are dropped, a scene in an
 * adventure the file doesn't hold joins the scenes in none.
 */
export function readScenes(
  raw: unknown,
  have: { maps: readonly string[]; encounters: readonly string[]; handouts: readonly string[]; entries: readonly string[] },
  adventures: readonly Adventure[] = [],
): Scene[] {
  if (!Array.isArray(raw)) return [];
  const ids = (v: unknown, known: readonly string[]) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && known.includes(x)) : []);
  const ref = (v: unknown, known: readonly string[]) => (typeof v === "string" && known.includes(v) ? v : null);
  const seen = new Set<string>();
  const scenes = raw.filter(rec).flatMap((s) => {
    if (typeof s.id !== "string" || typeof s.title !== "string" || seen.has(s.id)) return [];
    seen.add(s.id);
    return [
      clean({
        id: s.id,
        title: s.title,
        notes: typeof s.notes === "string" ? s.notes : "",
        mapId: ref(s.mapId, have.maps),
        encounterId: ref(s.encounterId, have.encounters),
        handoutIds: ids(s.handoutIds, have.handouts),
        entryIds: ids(s.entryIds, have.entries),
        done: s.done === true,
        adventureId: typeof s.adventureId === "string" && adventures.some((a) => a.id === s.adventureId) ? s.adventureId : null,
        events: readEvents(s.events),
      }),
    ];
  });
  return inPlanOrder(scenes, adventures);
}
