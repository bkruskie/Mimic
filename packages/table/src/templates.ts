/**
 * Area templates: the six area-of-effect shapes of SRD 5.2.1 (Rules Glossary, "Area of Effect"), placed on the map in
 * play for everyone at the table to see. They are play state: they live on the campaign while a map is shown, are
 * cleared when it stops being shown, and are never saved in backups.
 *
 * Shapes, as the SRD defines them, drawn flat on the map:
 * - Cone: from a point of origin in a chosen direction; its width at any point equals that point's distance from
 *   the origin (a triangle with a 1:1 base). Size: its length. The origin isn't included.
 * - Cube: from a point of origin anywhere on one face. Size: the length of each side. The origin isn't included.
 *   Here the cube stays square to the map: dragging straight out puts the origin in the middle of the near face,
 *   dragging diagonally puts it on the near corner (both on a face, as the SRD allows).
 * - Cylinder: from the centre of its circular top or bottom. Size: the radius of its base (its height doesn't show
 *   on a map). The origin is included.
 * - Emanation: from a creature or object in all directions. Size: how far it extends. The creature's own space
 *   (one 5-foot square here) isn't included.
 * - Line: from a point of origin in a straight path. Size: its length, and a width. The origin isn't included.
 * - Sphere: from a point of origin outward in all directions. Size: its radius. The origin is included.
 *
 * Which cells an area covers: SRD 5.2.1 ("Playing on a Grid") gives no rule for this, so a cell is covered when its
 * centre is inside the area. Centres that fall exactly on an edge are settled so that each area covers what it
 * should: a cube or line along grid lines covers whole rows of squares on one side (a 10-foot cube is 2 by 2
 * squares, a 5-foot-wide line is one row), and a cone keeps both its sides alike. An emanation counts squares
 * outward from the creature's space, as the SRD's grid rule counts ranges (a diagonal step is one square); on hexes
 * it counts hexes. On maps with no grid there are no cells: the shape is the area.
 *
 * Walls don't cut an area short here (the SRD's Total Cover rule): walls are the DM's secret, and covering them
 * would show players where they are. The DM rules on cover, as at a table.
 *
 * Positions are image pixels, so a template stays where it was placed whatever the zoom; five feet is one grid
 * size on every kind of grid.
 */
import { cellAt, cellCentre, cellDistance, cellLocator, columns, isGridless, rows, tokenCell, type GridMap, type Point } from "./grid.js";
import { activeMap, type Token } from "./map.js";
import type { HostCampaign } from "./host.js";

export const TEMPLATE_SHAPES = ["cone", "cube", "cylinder", "emanation", "line", "sphere"] as const;
export type TemplateShape = (typeof TEMPLATE_SHAPES)[number];
export const isTemplateShape = (v: unknown): v is TemplateShape => typeof v === "string" && (TEMPLATE_SHAPES as readonly string[]).includes(v);

/** Sizes in feet, in steps of 5: the SRD's areas run from a 5-foot Emanation to Meteor Swarm's 40-foot Spheres and
 * Sunbeam's 60-foot Line, and some features reach further. */
export const TEMPLATE_FEET_MIN = 5;
export const TEMPLATE_FEET_MAX = 300;
/** A Line's width in feet. */
export const LINE_WIDTH_MAX = 60;
/** Templates one player may have on the map at once. */
export const PLAYER_TEMPLATE_LIMIT = 3;
/** Templates on the map at once, everyone's together. */
export const TEMPLATE_LIMIT = 40;

/** What a template is: its shape and size in feet (and a Line's width). */
export interface TemplateSpec {
  shape: TemplateShape;
  size: number;
  /** A Line's width in feet. Only on Lines. */
  width?: number;
}

/** A template placed on a map: where its origin is and which way it points, in image pixels. */
export interface TemplatePlacement extends TemplateSpec {
  origin: Point;
  /** A point it points toward. For Spheres, Cylinders and Emanations, the origin again. */
  toward: Point;
}

/** Who placed a template: a player, the DM, or a co-DM. */
export type TemplatePlacer = { kind: "member"; id: string } | { kind: "dm" } | { kind: "codm"; id: string };

/** A template on the campaign, as the DM's device keeps it. */
export interface AreaTemplate extends TemplatePlacement {
  id: string;
  /** The map it was placed on: the map in play. */
  mapId: string;
  by: TemplatePlacer;
  /** Whose it is, as everyone sees it: the character's name, or the DM's or co-DM's. */
  byName: string;
  /** Seen by the DM and co-DMs only. */
  dmOnly?: true;
}

/** A template as a player or the display receives it: no ids of who placed it, only their name. */
export interface PublicTemplate extends TemplatePlacement {
  id: string;
  label: string;
  /** Placed by this viewer, so they may remove it. */
  mine: boolean;
}

/** Shapes placed by where they are rather than which way they point. */
export const isRadial = (shape: TemplateShape) => shape === "sphere" || shape === "cylinder" || shape === "emanation";

const SHAPE_NAMES: Record<TemplateShape, string> = { cone: "cone", cube: "cube", cylinder: "cylinder", emanation: "emanation", line: "line", sphere: "sphere" };

/** "15 ft cone", "20 ft radius sphere", "60 ft line, 5 ft wide". */
export function describeTemplate(t: TemplateSpec): string {
  if (t.shape === "line") return `${t.size} ft line, ${t.width ?? 5} ft wide`;
  if (t.shape === "sphere" || t.shape === "cylinder") return `${t.size} ft radius ${SHAPE_NAMES[t.shape]}`;
  return `${t.size} ft ${SHAPE_NAMES[t.shape]}`;
}

/** What the size of each shape measures, for its field. */
export const SIZE_LABEL: Record<TemplateShape, string> = { cone: "Length (ft)", cube: "Side (ft)", cylinder: "Radius (ft)", emanation: "Distance (ft)", line: "Length (ft)", sphere: "Radius (ft)" };

/** A size the host accepts: whole steps of 5 feet within the bounds. */
export const validFeet = (n: unknown, max = TEMPLATE_FEET_MAX): n is number => typeof n === "number" && Number.isInteger(n) && n % 5 === 0 && n >= TEMPLATE_FEET_MIN && n <= max;

/** The nearest size the host accepts: for a field as the person types. */
export const fitFeet = (n: number, max = TEMPLATE_FEET_MAX): number => (Number.isFinite(n) ? Math.max(TEMPLATE_FEET_MIN, Math.min(max, Math.round(n / 5) * 5)) : TEMPLATE_FEET_MIN);

// ---------- geometry ----------

/** Image pixels per foot: a grid size is five feet on every grid (with no grid, it is pixels per 5 feet). */
const pxPerFoot = (m: GridMap) => m.grid.size / 5;
const EPS = 1e-6;
/** A nudge that settles cell centres lying exactly on an edge: pixels, far smaller than anything drawn. */
const NUDGE = { x: 1e-3, y: 0.618e-3 };

const unit = (from: Point, to: Point): Point => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  return len < EPS ? { x: 1, y: 0 } : { x: dx / len, y: dy / len };
};

/** A Cube's direction: one of eight, square to the map. Each part is -1, 0 or 1. */
function cubeDirection(t: TemplatePlacement): Point {
  const a = Math.atan2(t.toward.y - t.origin.y, t.toward.x - t.origin.x);
  const step = Math.round(a / (Math.PI / 4));
  const d = Math.hypot(t.toward.x - t.origin.x, t.toward.y - t.origin.y) < EPS ? 0 : step;
  return { x: Math.round(Math.cos((d * Math.PI) / 4)), y: Math.round(Math.sin((d * Math.PI) / 4)) };
}

/** A Cube's square, in image pixels. */
function cubeBox(m: GridMap, t: TemplatePlacement): { x0: number; x1: number; y0: number; y1: number } {
  const s = t.size * pxPerFoot(m);
  const d = cubeDirection(t);
  const span = (o: number, k: number) => (k > 0 ? [o, o + s] : k < 0 ? [o - s, o] : [o - s / 2, o + s / 2]);
  const [x0, x1] = span(t.origin.x, d.x) as [number, number];
  const [y0, y1] = span(t.origin.y, d.y) as [number, number];
  return { x0, x1, y0, y1 };
}

/** Half a cell: the reach of a Medium creature's space from its centre, for Emanations. */
const half = (m: GridMap) => m.grid.size / 2;

/**
 * Whether a point is inside a template's area, as a shape: for maps with no grid, and for the area's own outline.
 * On a grid, use `coveredCells`, which also follows the grid's rules for Emanations.
 */
export function insideTemplate(m: GridMap, t: TemplatePlacement, p: Point): boolean {
  const f = pxPerFoot(m);
  const size = t.size * f;
  // A Cone's, Cube's or Line's point of origin isn't part of it (it matters where the origin is a cell's centre).
  if ((t.shape === "cone" || t.shape === "cube" || t.shape === "line") && Math.hypot(p.x - t.origin.x, p.y - t.origin.y) < 0.1) return false;
  switch (t.shape) {
    case "sphere":
    case "cylinder":
      // A centre on the edge counts: within a tenth of a pixel, as positions are kept to a tenth.
      return Math.hypot(p.x - t.origin.x, p.y - t.origin.y) <= size + 0.1;
    case "emanation": {
      const d = Math.hypot(p.x - t.origin.x, p.y - t.origin.y);
      return d > half(m) + EPS && d <= half(m) + size + EPS;
    }
    case "cone": {
      // Nudged along its axis, so a centre exactly on a side counts on both sides alike.
      const d = unit(t.origin, t.toward);
      const vx = p.x - t.origin.x + d.x * 1e-3;
      const vy = p.y - t.origin.y + d.y * 1e-3;
      const along = vx * d.x + vy * d.y;
      const across = Math.abs(vx * d.y - vy * d.x);
      return along > 2e-3 && along <= size && across <= along / 2;
    }
    case "line": {
      const d = unit(t.origin, t.toward);
      const vx = p.x + NUDGE.x - t.origin.x;
      const vy = p.y + NUDGE.y - t.origin.y;
      const along = vx * d.x + vy * d.y;
      const across = Math.abs(vx * d.y - vy * d.x);
      return along > 0 && along <= size && across <= ((t.width ?? 5) * f) / 2;
    }
    case "cube": {
      const b = cubeBox(m, t);
      const x = p.x + NUDGE.x;
      const y = p.y + NUDGE.y;
      return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
    }
  }
}

/** The area's bounding box in image pixels. */
function bounds(m: GridMap, t: TemplatePlacement): { x0: number; x1: number; y0: number; y1: number } {
  const size = t.size * pxPerFoot(m);
  if (t.shape === "cube") return cubeBox(m, t);
  const r = t.shape === "emanation" ? size + half(m) : t.shape === "line" ? Math.max(size, (t.width ?? 5) * pxPerFoot(m)) : size;
  return { x0: t.origin.x - r, x1: t.origin.x + r, y0: t.origin.y - r, y1: t.origin.y + r };
}

/**
 * The cells an area covers, as row-major indexes in ascending order: those whose centre is inside it (see the top
 * of this file), and for an Emanation those within its distance of the creature's cell, counted in steps. Empty on
 * a map with no grid.
 */
export function coveredCells(m: GridMap, t: TemplatePlacement): number[] {
  if (isGridless(m)) return [];
  const cols = columns(m);
  const rws = rows(m);
  if (t.shape === "emanation") {
    const from = cellAt(m, t.origin.x, t.origin.y);
    const steps = t.size / 5;
    const out: number[] = [];
    // A step to a neighbour changes column and row by at most one on every grid.
    for (let y = Math.max(0, from.y - steps); y <= Math.min(rws - 1, from.y + steps); y++) {
      for (let x = Math.max(0, from.x - steps); x <= Math.min(cols - 1, from.x + steps); x++) {
        const d = cellDistance(m, from, { x, y });
        if (d >= 1 && d <= steps) out.push(y * cols + x);
      }
    }
    return out;
  }
  const b = bounds(m, t);
  const at = cellLocator(m);
  const corners = [at(b.x0, b.y0), at(b.x1, b.y0), at(b.x0, b.y1), at(b.x1, b.y1)];
  const x0 = Math.max(0, Math.min(...corners.map((c) => c.x)) - 2);
  const x1 = Math.min(cols - 1, Math.max(...corners.map((c) => c.x)) + 2);
  const y0 = Math.max(0, Math.min(...corners.map((c) => c.y)) - 2);
  const y1 = Math.min(rws - 1, Math.max(...corners.map((c) => c.y)) + 2);
  const out: number[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) if (insideTemplate(m, t, cellCentre(m, x, y))) out.push(y * cols + x);
  }
  return out;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const circle = (c: Point, r: number) => `M${r1(c.x - r)} ${r1(c.y)}a${r1(r)} ${r1(r)} 0 1 0 ${r1(2 * r)} 0a${r1(r)} ${r1(r)} 0 1 0 ${r1(-2 * r)} 0Z`;
const poly = (pts: Point[]) => `M${pts.map((p) => `${r1(p.x)} ${r1(p.y)}`).join("L")}Z`;

/** The area's outline as an SVG path in image pixels, drawn with the even-odd rule (an Emanation has a hole). */
export function templatePath(m: GridMap, t: TemplatePlacement): string {
  const f = pxPerFoot(m);
  const size = t.size * f;
  const o = t.origin;
  switch (t.shape) {
    case "sphere":
    case "cylinder":
      return circle(o, size);
    case "emanation": {
      if (isGridless(m) || (m.grid.kind ?? "square") !== "square") return circle(o, half(m) + size) + circle(o, half(m));
      // On squares, the creature's square and every square within the distance, counted in steps: a square.
      const c = cellAt(m, o.x, o.y);
      const centre = cellCentre(m, c.x, c.y);
      const h = half(m);
      const box = (r: number) => poly([{ x: centre.x - r, y: centre.y - r }, { x: centre.x + r, y: centre.y - r }, { x: centre.x + r, y: centre.y + r }, { x: centre.x - r, y: centre.y + r }]);
      return box(h + size) + box(h);
    }
    case "cone": {
      const d = unit(o, t.toward);
      const end = { x: o.x + d.x * size, y: o.y + d.y * size };
      const n = { x: -d.y * (size / 2), y: d.x * (size / 2) };
      return poly([o, { x: end.x + n.x, y: end.y + n.y }, { x: end.x - n.x, y: end.y - n.y }]);
    }
    case "line": {
      const d = unit(o, t.toward);
      const w = ((t.width ?? 5) * f) / 2;
      const n = { x: -d.y * w, y: d.x * w };
      const end = { x: o.x + d.x * size, y: o.y + d.y * size };
      return poly([{ x: o.x + n.x, y: o.y + n.y }, { x: end.x + n.x, y: end.y + n.y }, { x: end.x - n.x, y: end.y - n.y }, { x: o.x - n.x, y: o.y - n.y }]);
    }
    case "cube": {
      const b = cubeBox(m, t);
      return poly([{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }]);
    }
  }
}

/**
 * Where a template's origin goes for a point under the pointer. On squares: the nearest corner or middle of a
 * square's edge, where an area's origin usually sits on a grid; an Emanation's is the centre of the creature's
 * square. On hexes: the centre of a hex. With no grid: the point itself.
 */
export function snapOrigin(m: GridMap, shape: TemplateShape, p: Point): Point {
  const clamp = (q: Point): Point => ({ x: r1(Math.max(0, Math.min(m.width, q.x))), y: r1(Math.max(0, Math.min(m.height, q.y))) });
  if (isGridless(m)) return clamp(p);
  if (shape === "emanation" || (m.grid.kind ?? "square") !== "square") {
    const c = cellAt(m, p.x, p.y);
    return clamp(cellCentre(m, c.x, c.y));
  }
  const { size, offsetX, offsetY } = m.grid;
  const u = (p.x - offsetX) / size;
  const v = (p.y - offsetY) / size;
  let su = Math.round(u * 2) / 2;
  let sv = Math.round(v * 2) / 2;
  // Both halves would be a square's centre: move the nearer one onto its grid line.
  if (su % 1 !== 0 && sv % 1 !== 0) {
    if (Math.abs(u - Math.round(u)) < Math.abs(v - Math.round(v))) su = Math.round(u);
    else sv = Math.round(v);
  }
  return clamp({ x: offsetX + su * size, y: offsetY + sv * size });
}

/** The tokens an area covers, from a list of tokens the viewer can see: on a grid by their cell, with no grid by their centre. */
export function tokensInTemplate<T extends Pick<Token, "x" | "y">>(m: GridMap, t: TemplatePlacement, tokens: readonly T[]): T[] {
  if (isGridless(m)) return tokens.filter((k) => insideTemplate(m, t, cellCentre(m, k.x, k.y)));
  const cells = new Set(coveredCells(m, t));
  const cols = columns(m);
  return tokens.filter((k) => {
    const c = tokenCell(k);
    return cells.has(c.y * cols + c.x);
  });
}

// ---------- checking what arrives ----------

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const coord = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 100000;
const point = (x: unknown): Point | null => (isRecord(x) && coord(x.x) && coord(x.y) ? { x: r1(x.x), y: r1(x.y) } : null);

/**
 * A template as it arrives from a player or co-DM, checked for its form: a shape, sizes in whole steps of 5 feet
 * within the bounds, a width on Lines only, and two points. Whether the points are on the map is checked against
 * the map when it is placed.
 */
export function parseTemplatePlacement(raw: unknown): TemplatePlacement | null {
  if (!isRecord(raw) || !isTemplateShape(raw.shape) || !validFeet(raw.size)) return null;
  const origin = point(raw.origin);
  const toward = point(raw.toward);
  if (!origin || !toward) return null;
  if (raw.shape === "line") {
    const width = raw.width === undefined ? 5 : raw.width;
    if (!validFeet(width, LINE_WIDTH_MAX)) return null;
    return { shape: "line", size: raw.size, width, origin, toward };
  }
  if (raw.width !== undefined) return null;
  return { shape: raw.shape, size: raw.size, origin, toward: isRadial(raw.shape) ? origin : toward };
}

// ---------- changes ----------

const touch = (c: HostCampaign): HostCampaign => ({ ...c, updatedAt: new Date().toISOString() });
const same = (a: TemplatePlacer, b: TemplatePlacer) => a.kind === b.kind && (a.kind === "dm" || (a as { id: string }).id === (b as { id: string }).id);

/** Templates on the map in play. Any others (from a map no longer shown) count for nothing. */
export const liveTemplates = (c: HostCampaign): AreaTemplate[] => {
  const m = activeMap(c);
  return m ? (c.templates ?? []).filter((t) => t.mapId === m.id) : [];
};

export function placerName(c: HostCampaign, by: TemplatePlacer): string | null {
  if (by.kind === "dm") return c.dmName?.trim() || "DM";
  if (by.kind === "codm") return c.coDmInvite ? c.coDms?.[by.id]?.name ?? null : null;
  const m = c.members[by.id];
  return m ? m.character?.name?.trim() || m.playerName : null;
}

/**
 * Places a template on the map in play. Refused (null) when no map is shown, the template is malformed or not on
 * the map, its placer isn't in the game, a player already has `PLAYER_TEMPLATE_LIMIT` there, or the map holds
 * `TEMPLATE_LIMIT`. Only the DM and co-DMs may place one that only they see. The host gives it its id.
 */
export function placeTemplate(c: HostCampaign, by: TemplatePlacer, raw: unknown, newId: () => string, opts: { dmOnly?: boolean } = {}): HostCampaign | null {
  const m = activeMap(c);
  const t = parseTemplatePlacement(raw);
  if (!m || !t || (opts.dmOnly && by.kind === "member")) return null;
  const on = (p: Point) => p.x >= 0 && p.y >= 0 && p.x <= m.width && p.y <= m.height;
  if (!on(t.origin) || !on(t.toward)) return null;
  const byName = placerName(c, by);
  if (!byName) return null;
  const live = liveTemplates(c);
  if (live.length >= TEMPLATE_LIMIT) return null;
  if (by.kind === "member" && live.filter((x) => same(x.by, by)).length >= PLAYER_TEMPLATE_LIMIT) return null;
  const placed: AreaTemplate = { ...t, id: newId(), mapId: m.id, by, byName, ...(opts.dmOnly ? { dmOnly: true as const } : {}) };
  return touch({ ...c, templates: [...live, placed] });
}

/**
 * Removes a template. A player may remove only their own; the DM and co-DMs any. Null when there is no such
 * template or it isn't theirs to remove.
 */
export function removeTemplate(c: HostCampaign, by: TemplatePlacer, id: string): HostCampaign | null {
  const t = liveTemplates(c).find((x) => x.id === id);
  if (!t) return null;
  if (by.kind === "member" && !same(t.by, by)) return null;
  return touch({ ...c, templates: liveTemplates(c).filter((x) => x.id !== id) });
}

/** "Clear templates": every template comes off the map. */
export function clearTemplates(c: HostCampaign): HostCampaign {
  return (c.templates ?? []).length ? touch({ ...c, templates: [] }) : c;
}

/** The templates a player (by member id) or the table display (null) sees: everyone's but those only the DM sees. */
export function publicTemplates(c: HostCampaign, viewer: string | null): PublicTemplate[] {
  return liveTemplates(c)
    .filter((t) => !t.dmOnly)
    .map((t) => ({
      id: t.id,
      shape: t.shape,
      size: t.size,
      ...(t.shape === "line" ? { width: t.width ?? 5 } : {}),
      origin: t.origin,
      toward: t.toward,
      label: t.byName,
      mine: viewer !== null && t.by.kind === "member" && t.by.id === viewer,
    }));
}

/** Whether a template from a co-DM's view or a player's view is well formed: for the app's own checks of what arrives. */
export function isPublicTemplate(x: unknown): x is PublicTemplate {
  return isRecord(x) && typeof x.id === "string" && typeof x.label === "string" && typeof x.mine === "boolean" && parseTemplatePlacement(x) !== null;
}
