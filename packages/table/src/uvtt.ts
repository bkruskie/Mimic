/**
 * Universal VTT map files (.dd2vtt from Dungeondraft, .df2vtt from DungeonFog, .uvtt): a map picture with its grid,
 * walls, doors and lights, in one JSON file. Reading one gives a map with walls and doors that block sight in play.
 *
 * Mimic Box's walls are squares, not lines: a wall line is turned into the squares it runs through. A wall along a grid
 * line takes the squares on its left (for an up-and-down line) or above it (for one across), so rooms keep their
 * floors; the DM can tidy walls with the Walls tool. A door becomes a door on the square at its middle, and a light a
 * light on its square, its reach in squares.
 *
 * The file is someone else's: every number is checked and every list capped before anything is built from it.
 */
import { LIGHT_MAX } from "./map.js";

export const UVTT_SIZE_MAX = 200;
const LINES_MAX = 20000;
const POINTS_MAX = 200000;

export interface UvttMap {
  /** The picture, as a data URL. */
  image: string;
  cols: number;
  rows: number;
  /** Picture pixels per square, as the file says. */
  pixelsPerGrid: number;
  /** Squares that block sight, as row-major indexes. */
  walls: number[];
  doors: { index: number; open: boolean }[];
  lights: { x: number; y: number; radius: number }[];
}

export class UvttError extends Error {}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const point = (x: unknown): { x: number; y: number } | null => (isRecord(x) && num(x.x) && num(x.y) ? { x: x.x, y: x.y } : null);

/** Reads a Universal VTT file's JSON. Throws UvttError, in plain words, when it isn't one this can read. */
export function readUvtt(raw: unknown): UvttMap {
  if (!isRecord(raw) || !isRecord(raw.resolution)) throw new UvttError("That file isn't a Universal VTT map: it has no grid size.");
  const r = raw.resolution;
  const size = point(r.map_size);
  const origin = point(r.map_origin) ?? { x: 0, y: 0 };
  if (!size || !num(r.pixels_per_grid) || r.pixels_per_grid < 8 || r.pixels_per_grid > 1000) throw new UvttError("That Universal VTT map's grid size can't be read.");
  const cols = Math.round(size.x);
  const rows = Math.round(size.y);
  if (cols < 1 || rows < 1 || cols > UVTT_SIZE_MAX || rows > UVTT_SIZE_MAX) throw new UvttError(`That map is ${cols} by ${rows} squares; Mimic Box takes maps up to ${UVTT_SIZE_MAX} squares a side.`);
  const image = typeof raw.image === "string" ? raw.image.trim() : "";
  if (!image || image.length > 70_000_000) throw new UvttError("That Universal VTT file has no picture, or one too large to open.");
  const dataUrl = image.startsWith("data:") ? image : `data:image/${image.startsWith("iVBOR") ? "png" : image.startsWith("/9j/") ? "jpeg" : "webp"};base64,${image}`;
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]*$/.test(dataUrl.slice(0, 400))) throw new UvttError("That Universal VTT file's picture isn't a PNG, JPEG or WebP.");

  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < cols && y < rows;
  const index = (x: number, y: number) => y * cols + x;
  const walls = new Set<number>();
  // Wall lines in squares from the map's top left. Points exactly on a grid line count to the left or above.
  const EPS = 1e-6;
  const cellOf = (v: number, along: boolean) => (along ? Math.floor(v - EPS) : Math.floor(v));
  let points = 0;
  const lines = Array.isArray(raw.line_of_sight) ? raw.line_of_sight.slice(0, LINES_MAX) : [];
  for (const line of lines) {
    if (!Array.isArray(line)) continue;
    const pts = line.map(point).filter((p): p is { x: number; y: number } => p !== null).map((p) => ({ x: p.x - origin.x, y: p.y - origin.y }));
    points += pts.length;
    if (points > POINTS_MAX) break;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const steps = Math.min(4000, Math.max(1, Math.ceil(length * 4)));
      const vertical = Math.abs(b.x - a.x) < EPS;
      const across = Math.abs(b.y - a.y) < EPS;
      for (let s = 0; s <= steps; s++) {
        const x = a.x + ((b.x - a.x) * s) / steps;
        const y = a.y + ((b.y - a.y) * s) / steps;
        // On a grid line, the square to the left or above; elsewhere, the square the point is in.
        const onV = vertical && Math.abs(x - Math.round(x)) < EPS;
        const onH = across && Math.abs(y - Math.round(y)) < EPS;
        const cx = cellOf(onV ? Math.round(x) : x, onV);
        const cy = cellOf(onH ? Math.round(y) : y, onH);
        if (inside(cx, cy)) walls.add(index(cx, cy));
      }
    }
  }
  const doors = new Map<number, boolean>();
  for (const p of (Array.isArray(raw.portals) ? raw.portals : []).slice(0, 2000)) {
    if (!isRecord(p)) continue;
    const at = point(p.position);
    if (!at) continue;
    const x = Math.floor(at.x - origin.x - EPS);
    const y = Math.floor(at.y - origin.y - EPS);
    const cx = Math.max(0, x);
    const cy = Math.max(0, y);
    if (!inside(cx, cy)) continue;
    walls.delete(index(cx, cy));
    doors.set(index(cx, cy), p.closed === false);
  }
  const lights: UvttMap["lights"] = [];
  for (const l of (Array.isArray(raw.lights) ? raw.lights : []).slice(0, 500)) {
    if (!isRecord(l)) continue;
    const at = point(l.position);
    if (!at || !num(l.range)) continue;
    const x = Math.floor(at.x - origin.x);
    const y = Math.floor(at.y - origin.y);
    if (inside(x, y) && l.range > 0) lights.push({ x, y, radius: Math.max(1, Math.min(LIGHT_MAX, Math.round(l.range))) });
  }
  return { image: dataUrl, cols, rows, pixelsPerGrid: r.pixels_per_grid, walls: [...walls].sort((a, b) => a - b), doors: [...doors].map(([index, open]) => ({ index, open })), lights };
}

/** Whether a file looks like a Universal VTT map, by its name. */
export const isUvttName = (name: string) => /\.(dd2vtt|df2vtt|uvtt)$/i.test(name);
