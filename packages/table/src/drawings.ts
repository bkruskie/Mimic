/**
 * Drawing on the map in play, and pings (ADR 0010): freehand lines and short notes that the DM, co-DMs and players
 * put on the map for everyone at the table, and a ripple that says "here" for a moment.
 *
 * Like area templates (templates.ts), drawings are play state: they live on the campaign while a map is shown, come
 * off when it stops being shown, and are never saved in backups. The DM and co-DMs may draw for themselves only
 * (dmOnly); players never receive those. A player may remove only their own drawings; the DM and co-DMs any.
 *
 * A ping is a point and who made it. The host keeps the last few, so they reach every device with the next view, and
 * each device plays a ping it hasn't seen once. Old pings are dropped as new ones come; the clocks of the devices
 * never decide anything.
 *
 * Positions are image pixels, as everywhere on the map.
 */
import { activeMap } from "./map.js";
import type { Point } from "./grid.js";
import type { HostCampaign } from "./host.js";
import { placerName, type TemplatePlacer } from "./templates.js";

/** The colours a drawing may be: chosen to read on dark and light maps alike. */
export const DRAW_COLOURS = ["#f2c14e", "#e4572e", "#4ea8de", "#7bd389", "#f4f1ea", "#1b1b1e", "#c77dff"] as const;
export const DRAW_WIDTHS = [3, 6, 12] as const;
/** Points in one line, after the sender has thinned it. */
export const DRAW_POINTS_MAX = 600;
export const DRAW_TEXT_MAX = 80;
/** Drawings one player may have on the map at once. */
export const PLAYER_DRAWING_LIMIT = 20;
/** Drawings on the map at once, everyone's together. */
export const DRAWING_LIMIT = 300;
/** Pings the host keeps: enough for each device to catch the latest, few enough to stay small. */
export const PING_KEEP = 6;

export type DrawingKind = "line" | "text";

/** A drawing as it is drawn: a line through points, or a note at one point. */
export interface DrawingShape {
  kind: DrawingKind;
  points: Point[];
  colour: string;
  width: number;
  /** A note's words. Only on text. */
  text?: string;
}

/** A drawing on the campaign, as the DM's device keeps it. */
export interface MapDrawing extends DrawingShape {
  id: string;
  mapId: string;
  by: TemplatePlacer;
  byName: string;
  /** Seen by the DM and co-DMs only. */
  dmOnly?: true;
}

/** A drawing as a player or the display receives it. */
export interface PublicDrawing extends DrawingShape {
  id: string;
  label: string;
  /** Drawn by this viewer, so they may remove it. */
  mine: boolean;
}

/** A ping on the map in play. */
export interface MapPing {
  id: string;
  mapId: string;
  x: number;
  y: number;
  byName: string;
  /** Seen by the DM and co-DMs only. */
  dmOnly?: true;
}

export interface PublicPing {
  id: string;
  x: number;
  y: number;
  label: string;
}

// ---------- checking what arrives ----------

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const coord = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 100000;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** A drawing as it arrives from a player or co-DM, checked for its form. Whether it is on the map is checked when it is placed. */
export function parseDrawing(raw: unknown): DrawingShape | null {
  if (!isRecord(raw) || (raw.kind !== "line" && raw.kind !== "text")) return null;
  if (typeof raw.colour !== "string" || !(DRAW_COLOURS as readonly string[]).includes(raw.colour)) return null;
  if (typeof raw.width !== "number" || !(DRAW_WIDTHS as readonly number[]).includes(raw.width)) return null;
  if (!Array.isArray(raw.points) || raw.points.length === 0 || raw.points.length > DRAW_POINTS_MAX) return null;
  const points: Point[] = [];
  for (const p of raw.points) {
    if (!isRecord(p) || !coord(p.x) || !coord(p.y)) return null;
    points.push({ x: r1(p.x), y: r1(p.y) });
  }
  if (raw.kind === "text") {
    const text = typeof raw.text === "string" ? raw.text.replace(/\s+/g, " ").trim().slice(0, DRAW_TEXT_MAX) : "";
    if (!text || points.length !== 1) return null;
    return { kind: "text", points, colour: raw.colour, width: raw.width, text };
  }
  if (points.length < 2) return null;
  return { kind: "line", points, colour: raw.colour, width: raw.width };
}

/** A ping's point as it arrives. */
export function parsePingPoint(raw: unknown): Point | null {
  return isRecord(raw) && coord(raw.x) && coord(raw.y) ? { x: r1(raw.x), y: r1(raw.y) } : null;
}

export function isPublicDrawing(x: unknown): x is PublicDrawing {
  return isRecord(x) && typeof x.id === "string" && typeof x.label === "string" && typeof x.mine === "boolean" && parseDrawing(x) !== null;
}

export function isPublicPing(x: unknown): x is PublicPing {
  return isRecord(x) && typeof x.id === "string" && typeof x.label === "string" && coord(x.x) && coord(x.y);
}

// ---------- changes ----------

const touch = (c: HostCampaign): HostCampaign => ({ ...c, updatedAt: new Date().toISOString() });
const same = (a: TemplatePlacer, b: TemplatePlacer) => a.kind === b.kind && (a.kind === "dm" || (a as { id: string }).id === (b as { id: string }).id);

/** Drawings on the map in play. Any others (from a map no longer shown) count for nothing. */
export const liveDrawings = (c: HostCampaign): MapDrawing[] => {
  const m = activeMap(c);
  return m ? (c.drawings ?? []).filter((d) => d.mapId === m.id) : [];
};

/** Puts a drawing on the map in play. Null when there's no map, it's malformed, off the map, or over a limit. */
export function placeDrawing(c: HostCampaign, by: TemplatePlacer, raw: unknown, newId: () => string, opts: { dmOnly?: boolean } = {}): HostCampaign | null {
  const m = activeMap(c);
  const d = parseDrawing(raw);
  if (!m || !d || (opts.dmOnly && by.kind === "member")) return null;
  if (!d.points.every((p) => p.x >= 0 && p.y >= 0 && p.x <= m.width && p.y <= m.height)) return null;
  const byName = placerName(c, by);
  if (!byName) return null;
  const live = liveDrawings(c);
  if (live.length >= DRAWING_LIMIT) return null;
  if (by.kind === "member" && live.filter((x) => same(x.by, by)).length >= PLAYER_DRAWING_LIMIT) return null;
  const placed: MapDrawing = { ...d, id: newId(), mapId: m.id, by, byName, ...(opts.dmOnly ? { dmOnly: true as const } : {}) };
  return touch({ ...c, drawings: [...live, placed] });
}

/** Takes a drawing off. A player may take off only their own; the DM and co-DMs any. */
export function removeDrawing(c: HostCampaign, by: TemplatePlacer, id: string): HostCampaign | null {
  const d = liveDrawings(c).find((x) => x.id === id);
  if (!d || (by.kind === "member" && !same(d.by, by))) return null;
  return touch({ ...c, drawings: liveDrawings(c).filter((x) => x.id !== id) });
}

/** Clears drawings: a player's own, or (for the DM and co-DMs) everyone's. */
export function clearDrawings(c: HostCampaign, by: TemplatePlacer): HostCampaign {
  const live = liveDrawings(c);
  const kept = by.kind === "member" ? live.filter((d) => !same(d.by, by)) : [];
  return kept.length === (c.drawings ?? []).length ? c : touch({ ...c, drawings: kept });
}

/** The drawings a player (by member id) or the table display (null) sees: everyone's but the DM's own. */
export function publicDrawings(c: HostCampaign, viewer: string | null): PublicDrawing[] {
  return liveDrawings(c)
    .filter((d) => !d.dmOnly)
    .map((d) => ({
      id: d.id,
      kind: d.kind,
      points: d.points,
      colour: d.colour,
      width: d.width,
      ...(d.kind === "text" ? { text: d.text } : {}),
      label: d.byName,
      mine: viewer !== null && d.by.kind === "member" && d.by.id === viewer,
    }));
}

/** Pings on the map in play. */
export const livePings = (c: HostCampaign): MapPing[] => {
  const m = activeMap(c);
  return m ? (c.pings ?? []).filter((p) => p.mapId === m.id) : [];
};

/** A ping on the map in play. Null when there's no map or the point is off it. */
export function ping(c: HostCampaign, by: TemplatePlacer, raw: unknown, newId: () => string, opts: { dmOnly?: boolean } = {}): HostCampaign | null {
  const m = activeMap(c);
  const p = parsePingPoint(raw);
  if (!m || !p || p.x < 0 || p.y < 0 || p.x > m.width || p.y > m.height || (opts.dmOnly && by.kind === "member")) return null;
  const byName = placerName(c, by);
  if (!byName) return null;
  const made: MapPing = { id: newId(), mapId: m.id, x: p.x, y: p.y, byName, ...(opts.dmOnly ? { dmOnly: true as const } : {}) };
  return touch({ ...c, pings: [...livePings(c), made].slice(-PING_KEEP) });
}

export function publicPings(c: HostCampaign): PublicPing[] {
  return livePings(c)
    .filter((p) => !p.dmOnly)
    .map((p) => ({ id: p.id, x: p.x, y: p.y, label: p.byName }));
}
