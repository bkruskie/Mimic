/**
 * Battle maps: an image on a grid of squares or hexes (see grid.ts), tokens on cells, and fog of war. Secrecy rule: a player or display
 * never receives pixels or tokens from squares the DM hasn't revealed. The image is cut into tiles; a tile is sent
 * only if one of its squares is revealed, and every unrevealed square inside it is painted over before it leaves
 * the DM's device. These functions decide what is allowed; the app does the pixel work.
 */
import { cellBounds, cellCentre, cellDistance, cellIndexLocator, cellLocator, cellPolygon, columns, GRID_KINDS, isGridless, rows, tokenCell, type Grid, type GridKind, type Point, type Rect } from "./grid.js";
import type { HostCampaign } from "./host.js";
import type { PublicTemplate } from "./templates.js";
import type { PublicDrawing, PublicPing } from "./drawings.js";

export { cellRect, columns, rows } from "./grid.js";

/** Tile edge in image pixels. */
export const TILE_SIZE = 512;
/** Longest image edge kept, in pixels: big enough for a table, small enough for phones. */
export const MAX_MAP_EDGE = 4096;

/**
 * Figures drawn on creature tokens: one per kind of creature, original drawings (apps/companion's figures.ts). The
 * names follow D&D's creature types; other rule systems map their own kinds onto them.
 */
export const FIGURES = ["aberration", "beast", "celestial", "construct", "dragon", "elemental", "fey", "fiend", "giant", "humanoid", "monstrosity", "ooze", "plant", "undead"] as const;
export type Figure = (typeof FIGURES)[number];
export const isFigure = (v: unknown): v is Figure => typeof v === "string" && (FIGURES as readonly string[]).includes(v);
/** The figure for a creature type such as "Humanoid (Goblinoid)" or "Swarm of Tiny Beasts", if one fits. */
export function figureForType(type: string | null | undefined): Figure | undefined {
  const lower = (type ?? "").toLowerCase();
  return FIGURES.find((f) => lower.includes(f));
}

export interface Token {
  id: string;
  name: string;
  /** Square column and row. */
  x: number;
  y: number;
  /** A player's own token: they may move it. */
  memberId: string | null;
  /** Hidden tokens are on the DM's map only. */
  hidden: boolean;
  color: string;
  /** Light the token carries, as how far it reaches in squares (bright and dim together). 0 or absent: none. */
  light?: number;
  /** How far the token sees with no light, in squares. Party tokens only matter. */
  darkvision?: number;
  /**
   * A creature a fight put here (running an encounter, or adding to the fight), not one the DM placed. Copies to
   * another campaign leave it behind (library.ts). Moving it in Prepare makes it the DM's own (placedByDm). The
   * DM's only: never sent. Absent on every token from before this mark existed.
   */
  fight?: true;
  /** A creature's figure, drawn instead of its initials. Party tokens have none. */
  figure?: Figure;
  /**
   * A creature the DM hands to one player (a familiar, a summoned creature, a mount): that member moves it, always
   * sees it, and it scouts for the party like their own token, until the DM hides it or takes it back. Never on a
   * player's own token.
   */
  controller?: string;
}

/** Whether a member may move a token: their own, or a creature the DM handed them. */
export const controls = (t: Token, memberId: string): boolean => t.memberId === memberId || (t.memberId === null && t.controller === memberId);

/** Tokens that see for the party and that the party always sees: players' own, and creatures handed to a player and not hidden. */
export const isPartyToken = (t: Token): boolean => t.memberId !== null || (!!t.controller && !t.hidden);

/** A token the DM moved in Prepare: part of the prepared map from now on, even if a fight brought it. */
export function placedByDm(t: Token): Token {
  if (!t.fight) return t;
  const { fight: _, ...rest } = t;
  return rest;
}

/** A light on the map: a brazier, a lamp, a glowing pool. */
export interface Light {
  id: string;
  x: number;
  y: number;
  /** How far it reaches, in squares. */
  radius: number;
}

/** The longest reach of a light or of darkvision, in squares. */
export const LIGHT_MAX = 30;

export interface MapScene {
  id: string;
  name: string;
  /** Image size in pixels after scaling. */
  width: number;
  height: number;
  /** Cell size in pixels, where the first full cell starts, and the kind of grid. */
  grid: Grid;
  /** Revealed squares, as row-major indexes (row × columns + column). */
  revealed: number[];
  tokens: Token[];
  /** Squares that block sight, as row-major indexes. The DM's only: never sent. */
  walls?: number[];
  /** Doors block sight while closed. The DM's only: never sent. */
  /** Doors on squares. A locked door can't be opened by players; the DM's side opens it, or unlocks it, at will. */
  doors?: { index: number; open: boolean; locked?: true }[];
  /** Reveal squares as the party's tokens come to see them. radius 0 means no limit. */
  explore?: { on: boolean; radius: number };
  /** Labelled pins, each on a layer: the DM's own, or the players' (shown once its cell is revealed). */
  pins?: Pin[];
  /**
   * A dark map: the party sees only squares that light reaches, or that are within a character's darkvision.
   * Squares seen before stay on players' maps, dimmed, and creatures on them aren't sent.
   */
  dark?: boolean;
  /** Lights placed on the map. Their positions are the DM's: players see only what they light. */
  lights?: Light[];
  /**
   * A map made in Mimic Box's map maker: its plan of squares and what stands on them, so it can be opened again and
   * changed. The picture, walls and doors are made from it. The DM's only: never sent.
   */
  made?: MadePlan;
}

/** Plan letters (the map maker's terrain, as in the demo maps): see the studio's maker for their names. */
export const PLAN_LETTERS = "#oD=pqca~.,Sgsnl";
export const PLAN_SIZE_MAX = 80;
export const PLAN_DECOR_MAX = 600;

/** A made map's plan: rows of letters, one per square, and the things placed on it, in squares. */
export interface MadePlan {
  look: "town" | "under";
  plan: string[];
  decor: { kind: string; x: number; y: number; w?: number; h?: number; turn?: 0 | 1 | 2 | 3 }[];
}

/** A made map's plan as it arrives in a backup, checked, or null. */
export function parseMadePlan(raw: unknown): MadePlan | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if ((r.look !== "town" && r.look !== "under") || !Array.isArray(r.plan) || r.plan.length < 1 || r.plan.length > PLAN_SIZE_MAX) return null;
  const width = typeof r.plan[0] === "string" ? r.plan[0].length : 0;
  if (width < 1 || width > PLAN_SIZE_MAX) return null;
  const rowOk = (row: unknown) => typeof row === "string" && row.length === width && [...row].every((ch) => PLAN_LETTERS.includes(ch));
  if (!r.plan.every(rowOk)) return null;
  const rowCount = r.plan.length;
  const int = (n: unknown, lo: number, hi: number): n is number => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  const decor = (Array.isArray(r.decor) ? r.decor : [])
    .filter((d): d is Record<string, unknown> => typeof d === "object" && d !== null)
    .filter((d) => typeof d.kind === "string" && /^[a-z]{2,20}$/.test(d.kind) && int(d.x, 0, width - 1) && int(d.y, 0, rowCount - 1))
    .slice(0, PLAN_DECOR_MAX)
    .map((d) => ({
      kind: d.kind as string,
      x: d.x as number,
      y: d.y as number,
      ...(int(d.w, 1, 12) ? { w: d.w } : {}),
      ...(int(d.h, 1, 12) ? { h: d.h } : {}),
      ...(int(d.turn, 1, 3) ? { turn: d.turn as 1 | 2 | 3 } : {}),
    }));
  return { look: r.look, plan: r.plan as string[], decor };
}

/** Map layers a pin can sit on. */
export const PIN_LAYERS = ["dm", "players"] as const;
export type PinLayer = (typeof PIN_LAYERS)[number];
export const PIN_TEXT_MAX = 40;

/** A labelled marker on a cell: a trap or an ambush on the DM's layer, an exit or a meeting point on the players'. */
export interface Pin {
  id: string;
  x: number;
  y: number;
  label: string;
  layer: PinLayer;
}

/** What a player or display receives about the map in play. */
export interface PublicMap {
  id: string;
  name: string;
  width: number;
  height: number;
  grid: MapScene["grid"];
  /** Tiles they may have, with a version that changes when the reveal inside the tile changes. */
  tiles: { tx: number; ty: number; version: string }[];
  tokens: Token[];
  /** Doors on revealed squares: players can see them, and open or close the ones next to their token. */
  doors: { x: number; y: number; open: boolean }[];
  /** The token whose turn it is in combat, if the audience can see it. */
  activeTokenId: string | null;
  /** Pins on the players' layer, on revealed cells. The DM's layer is never sent. */
  pins: { id: string; x: number; y: number; label: string }[];
  /** On a dark map, the revealed squares the party can see right now; the rest are drawn dimmed. null: not dark. */
  seen: number[] | null;
  /** Area templates on the map, those only the DM sees left out (templates.ts). Missing from older hosts. */
  templates?: PublicTemplate[];
  /** Lines and notes on the map, and its latest pings, those only the DM sees left out (drawings.ts). Missing from older hosts. */
  drawings?: PublicDrawing[];
  pings?: PublicPing[];
}

export const tileColumns = (m: Pick<MapScene, "width">) => Math.ceil(m.width / TILE_SIZE);
export const tileRows = (m: Pick<MapScene, "height">) => Math.ceil(m.height / TILE_SIZE);
const cellIndex = (m: MapScene, x: number, y: number) => y * columns(m) + x;

export function isRevealed(m: MapScene, x: number, y: number): boolean {
  return m.revealed.includes(cellIndex(m, x, y));
}

const overlap = (a: Rect, b: Rect): Rect | null => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const bot = Math.min(a.y + a.h, b.y + b.h);
  return r > x && bot > y ? { x, y, w: r - x, h: bot - y } : null;
};

const tileRect = (m: Pick<MapScene, "width" | "height">, tx: number, ty: number): Rect => ({ x: tx * TILE_SIZE, y: ty * TILE_SIZE, w: Math.min(TILE_SIZE, m.width - tx * TILE_SIZE), h: Math.min(TILE_SIZE, m.height - ty * TILE_SIZE) });

/** The cells that could overlap a rectangle: every cell under it, and two more all round (hexes and margins). */
function cellRange(m: MapScene, r: Rect): { x0: number; x1: number; y0: number; y1: number } {
  const at = cellLocator(m);
  const corners = [at(r.x, r.y), at(r.x + r.w, r.y), at(r.x, r.y + r.h), at(r.x + r.w, r.y + r.h)];
  return {
    x0: Math.max(0, Math.min(...corners.map((c) => c.x)) - 2),
    x1: Math.min(columns(m) - 1, Math.max(...corners.map((c) => c.x)) + 2),
    y0: Math.max(0, Math.min(...corners.map((c) => c.y)) - 2),
    y1: Math.min(rows(m) - 1, Math.max(...corners.map((c) => c.y)) + 2),
  };
}

/**
 * For one tile: whether it may be sent at all, and the outlines (in tile pixels) of the revealed cells in it.
 * Everything else in the tile is painted over before it is sent, including any margin outside every cell.
 * `version` lists the revealed cells inside the tile, so a reveal change means a fresh tile.
 */
export function tilePlan(m: MapScene, tx: number, ty: number): { send: boolean; keep: Point[][]; version: string } {
  const tile = tileRect(m, tx, ty);
  const keep: Point[][] = [];
  const open: number[] = [];
  const shown = new Set(m.revealed);
  const { x0, x1, y0, y1 } = cellRange(m, tile);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!shown.has(cellIndex(m, x, y)) || !overlap(cellBounds(m, x, y), tile)) continue;
      open.push(cellIndex(m, x, y));
      keep.push(cellPolygon(m, x, y).map((p) => ({ x: p.x - tile.x, y: p.y - tile.y })));
    }
  }
  return { send: open.length > 0, keep, version: open.join(".") };
}

/**
 * The tiles a reveal lets through, with their versions: what `tilePlan` says for every tile, worked out in one pass
 * over the revealed cells. Kept per revealed list (maps are never changed in place), so every audience of a change
 * shares one answer.
 */
const tileCache = new WeakMap<readonly number[], { key: string; tiles: PublicMap["tiles"] }>();
function sentTiles(m: MapScene): PublicMap["tiles"] {
  const key = `${m.width}x${m.height}:${m.grid.size}:${m.grid.offsetX}:${m.grid.offsetY}:${m.grid.kind ?? "square"}`;
  const hit = tileCache.get(m.revealed);
  if (hit && hit.key === key) return hit.tiles.map((t) => ({ ...t }));
  const cols = columns(m);
  const total = cols * rows(m);
  const tcols = tileColumns(m);
  const trows = tileRows(m);
  const open: number[][] = Array.from({ length: tcols * trows }, () => []);
  // Ascending order, as tilePlan walks the cells row by row.
  for (const i of [...new Set(m.revealed)].filter((i) => Number.isInteger(i) && i >= 0 && i < total).sort((a, b) => a - b)) {
    const b = cellBounds(m, i % cols, Math.floor(i / cols));
    for (let ty = Math.max(0, Math.floor(b.y / TILE_SIZE)); ty <= Math.min(trows - 1, Math.floor((b.y + b.h) / TILE_SIZE)); ty++) {
      for (let tx = Math.max(0, Math.floor(b.x / TILE_SIZE)); tx <= Math.min(tcols - 1, Math.floor((b.x + b.w) / TILE_SIZE)); tx++) {
        if (overlap(b, tileRect(m, tx, ty))) open[ty * tcols + tx]!.push(i);
      }
    }
  }
  const tiles: PublicMap["tiles"] = [];
  for (let ty = 0; ty < trows; ty++) {
    for (let tx = 0; tx < tcols; tx++) {
      const cells = open[ty * tcols + tx]!;
      if (cells.length) tiles.push({ tx, ty, version: cells.join(".") });
    }
  }
  tileCache.set(m.revealed, { key, tiles });
  return tiles.map((t) => ({ ...t }));
}

/** What every audience of one map shares: the tiles and, on a dark map, the squares seen now. Kept per map. */
const viewCache = new WeakMap<MapScene, { revealed: Set<number>; seen: number[] | null }>();

export function publicMap(m: MapScene, viewer: string | null, activeTokenId: string | null = null): PublicMap {
  const tiles = sentTiles(m);
  let shared = viewCache.get(m);
  if (!shared) {
    const revealed = new Set(m.revealed);
    // On a dark map, what the party sees now: revealed squares that light or darkvision reaches.
    const seen = m.dark ? partyVision(m).filter((i) => revealed.has(i)).sort((a, b) => a - b) : null;
    shared = { revealed, seen };
    viewCache.set(m, shared);
  }
  const { revealed } = shared;
  const seen = shared.seen ? [...shared.seen] : null;
  const seenSet = seen ? new Set(seen) : null;
  const cols = columns(m);
  const shown = (x: number, y: number) => revealed.has(y * cols + x);
  // Tokens on revealed squares (on a dark map, squares seen now), never hidden ones; a player always sees their own
  // token, and the party sees each other.
  const tokens = m.tokens.filter((t) => {
    if (viewer !== null && (t.memberId === viewer || (t.controller === viewer && !t.hidden))) return true;
    if (t.hidden) return false;
    const { x, y } = tokenCell(t);
    if (!shown(x, y)) return false;
    return !seenSet || isPartyToken(t) || seenSet.has(cellIndex(m, x, y));
  }).map((t) => (t.fight ? placedByDm(t) : t));
  const doors = (m.doors ?? [])
    .map((d) => ({ x: d.index % cols, y: Math.floor(d.index / cols), open: d.open }))
    .filter((d) => shown(d.x, d.y));
  return {
    id: m.id,
    name: m.name,
    width: m.width,
    height: m.height,
    grid: m.grid,
    tiles,
    tokens,
    doors,
    activeTokenId: activeTokenId && tokens.some((t) => t.id === activeTokenId) ? activeTokenId : null,
    pins: (m.pins ?? []).filter((p) => p.layer === "players" && shown(p.x, p.y)).map(({ id, x, y, label }) => ({ id, x, y, label })),
    seen,
  };
}

// ---------- changes ----------

const touch = (c: HostCampaign): HostCampaign => ({ ...c, updatedAt: new Date().toISOString() });
const withMap = (c: HostCampaign, id: string, fn: (m: MapScene) => MapScene): HostCampaign =>
  touch({ ...c, maps: (c.maps ?? []).map((m) => (m.id === id ? fn(m) : m)) });

export function addMap(c: HostCampaign, m: MapScene): HostCampaign {
  return touch({ ...c, maps: [...(c.maps ?? []), m] });
}

export function removeMap(c: HostCampaign, id: string): HostCampaign {
  const shown = c.activeMapId === id;
  return touch({ ...c, maps: (c.maps ?? []).filter((m) => m.id !== id), activeMapId: shown ? null : c.activeMapId ?? null, ...(shown ? { templates: [], drawings: [], pings: [] } : {}) });
}

/** Which map players and the display see; null shows none. Area templates come off when the map stops being shown. */
export function setActiveMap(c: HostCampaign, id: string | null): HostCampaign {
  return touch({ ...c, activeMapId: id, ...(id !== (c.activeMapId ?? null) ? { templates: [], drawings: [], pings: [] } : {}) });
}

export function setGrid(c: HostCampaign, id: string, grid: Grid): HostCampaign {
  const size = Math.max(16, Math.min(400, Math.round(grid.size)));
  const kind: GridKind = GRID_KINDS.includes(grid.kind as GridKind) ? (grid.kind as GridKind) : "square";
  // A hex grid's pattern repeats every two cells across its shifted direction.
  const period = kind === "hex-rows" || kind === "hex-columns" ? size * 2 : size;
  const offset = (n: number) => Math.max(0, Math.round(n)) % period;
  // Changing the grid changes what every cell covers, so the fog, walls and doors start over; tokens are kept
  // on cells that still exist.
  return withMap(c, id, (m) => {
    const next = { ...m, grid: { size, offsetX: offset(grid.offsetX), offsetY: offset(grid.offsetY), kind }, revealed: [], walls: [], doors: [] };
    const fit = (t: Token) => ({ ...t, x: Math.min(t.x, columns(next) - 1), y: Math.min(t.y, rows(next) - 1) });
    return { ...next, tokens: next.tokens.map(fit) };
  });
}

export function setRevealed(c: HostCampaign, id: string, cells: { x: number; y: number }[], revealed: boolean): HostCampaign {
  return withMap(c, id, (m) => {
    const set = new Set(m.revealed);
    for (const { x, y } of cells) {
      if (x < 0 || y < 0 || x >= columns(m) || y >= rows(m)) continue;
      if (revealed) set.add(cellIndex(m, x, y));
      else set.delete(cellIndex(m, x, y));
    }
    return { ...m, revealed: [...set].sort((a, b) => a - b) };
  });
}

export function revealAll(c: HostCampaign, id: string, revealed: boolean): HostCampaign {
  return withMap(c, id, (m) => ({ ...m, revealed: revealed ? Array.from({ length: columns(m) * rows(m) }, (_, i) => i) : [] }));
}

export function saveToken(c: HostCampaign, mapId: string, t: Token): HostCampaign {
  return withMap(c, mapId, (m) => ({ ...m, tokens: m.tokens.some((x) => x.id === t.id) ? m.tokens.map((x) => (x.id === t.id ? t : x)) : [...m.tokens, t] }));
}

export function removeToken(c: HostCampaign, mapId: string, tokenId: string): HostCampaign {
  return withMap(c, mapId, (m) => ({ ...m, tokens: m.tokens.filter((t) => t.id !== tokenId) }));
}

/**
 * A player moves a token. Allowed only for their own token, on the map in play, to a square inside the map.
 * Returns null when the move is refused.
 */
export function movePlayerToken(c: HostCampaign, memberId: string, tokenId: string, x: number, y: number): HostCampaign | null {
  const m = (c.maps ?? []).find((s) => s.id === c.activeMapId);
  const token = m?.tokens.find((t) => t.id === tokenId);
  if (!m || !token || !controls(token, memberId) || (token.memberId === null && token.hidden)) return null;
  // Whole cells, except on a map with no grid, where a token stands anywhere (to 1/100 of a cell).
  const ok = (n: number) => (isGridless(m) ? Number.isFinite(n) && Math.round(n * 100) === n * 100 : Number.isInteger(n));
  if (!ok(x) || !ok(y) || x < 0 || y < 0 || x > columns(m) - 1 || y > rows(m) - 1) return null;
  return explore(saveToken(c, m.id, { ...token, x, y }), m.id);
}

/**
 * Hands a creature to a player, or takes it back (null). Only creatures, and only to a member of the campaign. The
 * party may now see further, so exploring runs again.
 */
export function setTokenController(c: HostCampaign, mapId: string, tokenId: string, memberId: string | null): HostCampaign {
  const m = (c.maps ?? []).find((s) => s.id === mapId);
  const token = m?.tokens.find((t) => t.id === tokenId);
  if (!m || !token || token.memberId !== null || (memberId !== null && !c.members[memberId])) return c;
  const { controller: _old, ...rest } = token;
  return explore(saveToken(c, mapId, memberId ? { ...rest, controller: memberId } : rest), mapId);
}

/** The map players see, if any. */
export function activeMap(c: HostCampaign): MapScene | null {
  return (c.maps ?? []).find((m) => m.id === c.activeMapId) ?? null;
}

// ---------- walls, doors, measuring and exploration ----------

/** Feet per cell. On squares a diagonal step costs the same as a straight one (the SRD's rule). */
export const FEET_PER_SQUARE = 5;

/** Distance in feet between two cells. Without a map, the cells are squares. */
export function distanceFeet(a: Point, b: Point, m?: Pick<MapScene, "width" | "height" | "grid">): number {
  const steps = m ? cellDistance(m, a, b) : Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  return Math.round(steps * FEET_PER_SQUARE);
}

/*
 * Sight is worked out often: on every move while exploring, and on every change on a dark map, for each audience.
 * What it depends on is cached per map geometry (size, grid, walls and doors): which squares block sight, what each
 * light reaches, and what each party token sees from where it stands. Maps are never changed in place (every
 * change makes new arrays), so the walls and doors arrays identify the geometry. Moving one token then costs that
 * token's sight, not the whole party's, and a move back to a square seen from before costs nothing.
 */
interface Geometry {
  key: string;
  cols: number;
  rows: number;
  /** 1 where a wall or a closed door stands. */
  block: Uint8Array;
  at: (px: number, py: number) => number;
  /** Cells seen or lit from a cell, by the cell, the reach and what else the answer depends on. */
  sight: Map<string, number[]>;
  /** Lit squares for a set of lights, with an id that stands for that set. */
  lit: Map<string, { id: number; cells: Set<number> }>;
}
const SIGHT_CACHE_LIMIT = 2000;
const NONE: readonly never[] = [];
const geometries = new WeakMap<object, WeakMap<object, Geometry>>();
let litIds = 0;

function geometry(m: MapScene): Geometry {
  const walls = m.walls ?? NONE;
  const doors = m.doors ?? NONE;
  const key = `${m.width}x${m.height}:${m.grid.size}:${m.grid.offsetX}:${m.grid.offsetY}:${m.grid.kind ?? "square"}`;
  let byDoors = geometries.get(walls);
  if (!byDoors) geometries.set(walls, (byDoors = new WeakMap()));
  const hit = byDoors.get(doors);
  if (hit && hit.key === key) return hit;
  const cols = columns(m);
  const rws = rows(m);
  const block = new Uint8Array(cols * rws);
  for (const i of walls) if (i >= 0 && i < block.length) block[i] = 1;
  for (const d of doors) if (!d.open && d.index >= 0 && d.index < block.length) block[d.index] = 1;
  const g: Geometry = { key, cols, rows: rws, block, at: cellIndexLocator(m), sight: new Map(), lit: new Map() };
  byDoors.set(doors, g);
  return g;
}

const remember = <T>(cache: Map<string, T>, key: string, value: T): T => {
  if (cache.size >= SIGHT_CACHE_LIMIT) cache.clear();
  cache.set(key, value);
  return value;
};

function sees(m: MapScene, g: Geometry, from: Point, to: Point): boolean {
  const { cols, block } = g;
  if ((m.grid.kind ?? "square") !== "square") {
    // Hexes: sample the line between the two centres in pixels, four samples per cell crossed.
    const a = cellCentre(m, from.x, from.y);
    const b = cellCentre(m, to.x, to.y);
    const n = Math.max(1, cellDistance(m, from, to) * 4);
    const start = from.y * cols + from.x;
    const end = to.y * cols + to.x;
    for (let s = 1; s < n; s++) {
      const c = g.at(a.x + ((b.x - a.x) * s) / n, a.y + ((b.y - a.y) * s) / n);
      if (c === start || c === end) continue;
      if (block[c]) return false;
    }
    return true;
  }
  const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) * 4;
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const x = Math.floor(from.x + 0.5 + (to.x - from.x) * t);
    const y = Math.floor(from.y + 0.5 + (to.y - from.y) * t);
    if ((x === from.x && y === from.y) || (x === to.x && y === to.y)) continue;
    if (block[y * cols + x]) return false;
  }
  return true;
}

/**
 * Whether square `to` can be seen from square `from`: a straight line between their centres, sampled finely, must
 * not pass through a wall square or a closed door. The squares at either end don't block (you see the wall itself).
 */
export function canSee(m: MapScene, from: { x: number; y: number }, to: { x: number; y: number }): boolean {
  return sees(m, geometry(m), from, to);
}

/**
 * Cells within `reach` of a cell, as row-major indexes in ascending order. A step to a neighbour changes a cell's
 * column and row by at most one on every grid, so every cell within reach is inside this box.
 */
function* around(g: Geometry, c: Point, reach: number): Generator<number> {
  const r = Math.ceil(reach);
  for (let y = Math.max(0, c.y - r); y <= Math.min(g.rows - 1, c.y + r); y++) {
    for (let x = Math.max(0, c.x - r); x <= Math.min(g.cols - 1, c.x + r); x++) yield y * g.cols + x;
  }
}

/** The squares one light lights: within its reach and in sight of it. */
function lightReach(m: MapScene, g: Geometry, l: { x: number; y: number; radius: number }): number[] {
  const key = `light:${l.x},${l.y},${l.radius}`;
  const hit = g.sight.get(key);
  if (hit) return hit;
  const out: number[] = [];
  for (const i of around(g, l, l.radius)) {
    const to = { x: i % g.cols, y: Math.floor(i / g.cols) };
    if (cellDistance(m, l, to) <= l.radius && sees(m, g, l, to)) out.push(i);
  }
  return remember(g.sight, key, out);
}

function lit(m: MapScene, g: Geometry): { id: number; cells: Set<number> } {
  const sources = [...(m.lights ?? []), ...m.tokens.filter((t) => (t.light ?? 0) > 0).map((t) => ({ ...tokenCell(t), radius: t.light! }))];
  const key = sources.map((l) => `${l.x},${l.y},${l.radius}`).join(";");
  const hit = g.lit.get(key);
  if (hit) return hit;
  const cells = new Set<number>();
  for (const l of sources) for (const i of lightReach(m, g, l)) cells.add(i);
  return remember(g.lit, key, { id: ++litIds, cells });
}

/**
 * Squares that light reaches: within each light's reach, from the map's lights and from tokens carrying one, and
 * not behind a wall or closed door from it.
 */
export function litCells(m: MapScene): Set<number> {
  return new Set(lit(m, geometry(m)).cells);
}

/**
 * Squares the party's tokens can see, within `radius` squares (or the whole map when radius is 0), in ascending
 * order. On a dark map a square must also be lit, or within the token's darkvision.
 */
export function partyVision(m: MapScene): number[] {
  const g = geometry(m);
  const radius = m.explore?.radius ?? 0;
  const light = m.dark ? lit(m, g) : null;
  const out = new Set<number>();
  for (const token of m.tokens.filter(isPartyToken)) {
    for (const i of tokenSight(m, g, tokenCell(token), radius, light, token.darkvision ?? 0)) out.add(i);
  }
  return [...out].sort((a, b) => a - b);
}

/** What one party token sees from a square. */
function tokenSight(m: MapScene, g: Geometry, t: Point, radius: number, light: { id: number; cells: Set<number> } | null, dark: number): number[] {
  const key = `token:${t.x},${t.y},${radius},${light ? `${light.id},${dark}` : "day"}`;
  const hit = g.sight.get(key);
  if (hit) return hit;
  // Where to look: every square within the sight radius; on a dark map, only lit squares and those in darkvision.
  let candidates: Iterable<number>;
  if (light) candidates = [...new Set([...light.cells, ...around(g, t, dark)])].sort((a, b) => a - b);
  else candidates = radius ? around(g, t, radius) : Array.from({ length: g.cols * g.rows }, (_, i) => i);
  const out: number[] = [];
  for (const i of candidates) {
    const to = { x: i % g.cols, y: Math.floor(i / g.cols) };
    const d = cellDistance(m, t, to);
    if (radius && d > radius) continue;
    if (light && !light.cells.has(i) && d > dark) continue;
    if (sees(m, g, t, to)) out.push(i);
  }
  return remember(g.sight, key, out);
}

/** With exploration on, adds what the party can now see to the revealed squares. Nothing is hidden again. */
export function explore(c: HostCampaign, mapId: string): HostCampaign {
  const m = (c.maps ?? []).find((s) => s.id === mapId);
  if (!m?.explore?.on) return c;
  const seen = partyVision(m);
  const revealed = new Set(m.revealed);
  if (seen.every((i) => revealed.has(i))) return c;
  return withMap(c, mapId, (s) => ({ ...s, revealed: [...new Set([...s.revealed, ...seen])].sort((a, b) => a - b) }));
}

const reach = (n: number) => Math.max(0, Math.min(LIGHT_MAX, Math.round(n)));

/** Makes a map dark or lit. */
export function setDark(c: HostCampaign, mapId: string, dark: boolean): HostCampaign {
  return explore(withMap(c, mapId, (m) => ({ ...m, dark })), mapId);
}

/** Puts a light on a square, or takes away the one already there. */
export function toggleLight(c: HostCampaign, mapId: string, light: Light): HostCampaign {
  return explore(
    withMap(c, mapId, (m) => {
      const lights = m.lights ?? [];
      const here = lights.find((l) => l.x === light.x && l.y === light.y);
      return { ...m, lights: here ? lights.filter((l) => l !== here) : [...lights, { ...light, radius: reach(light.radius) || 1 }] };
    }),
    mapId,
  );
}

/** Sets the light a token carries and how far it sees in the dark. */
export function setTokenSight(c: HostCampaign, mapId: string, tokenId: string, sight: { light?: number; darkvision?: number }): HostCampaign {
  return explore(
    withMap(c, mapId, (m) => ({
      ...m,
      tokens: m.tokens.map((t) => {
        if (t.id !== tokenId) return t;
        const next = { ...t, ...(sight.light !== undefined ? { light: reach(sight.light) } : {}), ...(sight.darkvision !== undefined ? { darkvision: reach(sight.darkvision) } : {}) };
        if (!next.light) delete next.light;
        if (!next.darkvision) delete next.darkvision;
        return next;
      }),
    })),
    mapId,
  );
}

export function setExplore(c: HostCampaign, mapId: string, settings: { on: boolean; radius: number }): HostCampaign {
  const next = withMap(c, mapId, (m) => ({ ...m, explore: { on: settings.on, radius: Math.max(0, Math.min(60, Math.round(settings.radius))) } }));
  return explore(next, mapId);
}

/** Adds or removes wall squares. A wall replaces any door on the same square. */
export function setWalls(c: HostCampaign, mapId: string, cells: { x: number; y: number }[], wall: boolean): HostCampaign {
  return withMap(c, mapId, (m) => {
    const cols = columns(m);
    const idx = cells.filter(({ x, y }) => x >= 0 && y >= 0 && x < cols && y < rows(m)).map(({ x, y }) => y * cols + x);
    const walls = new Set(m.walls ?? []);
    for (const i of idx) wall ? walls.add(i) : walls.delete(i);
    // Painting walls or erasing both clear any door on those squares.
    const doors = (m.doors ?? []).filter((d) => !idx.includes(d.index));
    return { ...m, walls: [...walls].sort((a, b) => a - b), doors };
  });
}

/** Clicking a square with the door tool: adds a closed door, then opens and closes it. */
export function cycleDoor(c: HostCampaign, mapId: string, x: number, y: number): HostCampaign {
  const next = withMap(c, mapId, (m) => {
    const i = y * columns(m) + x;
    const doors = m.doors ?? [];
    const door = doors.find((d) => d.index === i);
    return {
      ...m,
      walls: (m.walls ?? []).filter((w) => w !== i),
      // Opening a locked door unlocks it: the DM's side may.
      doors: door ? doors.map((d) => (d.index === i ? (d.open ? { ...d, open: false } : { index: i, open: true }) : d)) : [...doors, { index: i, open: false }],
    };
  });
  return explore(next, mapId);
}

/** Locks or unlocks a door; a locked door is closed. */
export function setDoorLock(c: HostCampaign, mapId: string, x: number, y: number, locked: boolean): HostCampaign {
  const next = withMap(c, mapId, (m) => {
    const i = y * columns(m) + x;
    return { ...m, doors: (m.doors ?? []).map((d) => (d.index !== i ? d : locked ? { index: d.index, open: false, locked: true as const } : { index: d.index, open: d.open })) };
  });
  return explore(next, mapId);
}

/** Opens or closes a door by its square, whatever its lock: the DM's side, and events. Opening unlocks it. */
export function setDoorOpen(c: HostCampaign, mapId: string, index: number, open: boolean): HostCampaign {
  return explore(withMap(c, mapId, (m) => ({ ...m, doors: (m.doors ?? []).map((d) => (d.index !== index ? d : open ? { index, open: true } : { ...d, open: false })) })), mapId);
}

/** The door a player tried that is locked, if that's why it didn't open. */
export function lockedDoorTried(c: HostCampaign, memberId: string, x: number, y: number): boolean {
  const m = activeMap(c);
  if (!m) return false;
  const door = (m.doors ?? []).find((d) => d.index === y * columns(m) + x);
  const own = m.tokens.find((t) => t.memberId === memberId);
  return Boolean(door?.locked && own && isRevealed(m, x, y) && cellDistance(m, own, { x, y }) <= (isGridless(m) ? 1.5 : 1));
}

/**
 * A player opens or closes a door. Allowed only on the map in play, for a door on a revealed square that is next to
 * (or under) the player's own token. Returns null when refused.
 */
export function togglePlayerDoor(c: HostCampaign, memberId: string, x: number, y: number): HostCampaign | null {
  const m = activeMap(c);
  if (!m || !Number.isInteger(x) || !Number.isInteger(y)) return null;
  const i = y * columns(m) + x;
  const door = (m.doors ?? []).find((d) => d.index === i);
  const own = m.tokens.find((t) => t.memberId === memberId);
  // Next to the token: one step, or with no grid within a cell and a half (a diagonal neighbour).
  if (!door || door.locked || !own || !isRevealed(m, x, y) || cellDistance(m, own, { x, y }) > (isGridless(m) ? 1.5 : 1)) return null;
  return explore(withMap(c, m.id, (s) => ({ ...s, doors: (s.doors ?? []).map((d) => (d.index === i ? { ...d, open: !d.open } : d)) })), m.id);
}

// ---------- pins ----------

/** Adds a pin, or replaces the one already on that cell and layer. Empty labels are refused. */
export function placePin(c: HostCampaign, mapId: string, pin: Pin): HostCampaign {
  const label = pin.label.trim().slice(0, PIN_TEXT_MAX);
  if (!label || !PIN_LAYERS.includes(pin.layer)) return c;
  return withMap(c, mapId, (m) => {
    if (!Number.isInteger(pin.x) || !Number.isInteger(pin.y) || pin.x < 0 || pin.y < 0 || pin.x >= columns(m) || pin.y >= rows(m)) return m;
    const others = (m.pins ?? []).filter((p) => !(p.x === pin.x && p.y === pin.y && p.layer === pin.layer));
    return { ...m, pins: [...others, { ...pin, label }] };
  });
}

export function removePin(c: HostCampaign, mapId: string, pinId: string): HostCampaign {
  return withMap(c, mapId, (m) => ({ ...m, pins: (m.pins ?? []).filter((p) => p.id !== pinId) }));
}
