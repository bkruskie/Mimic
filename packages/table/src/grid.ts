/**
 * Grid geometry for battle maps: squares, hexes in rows (pointy tops, odd rows shifted right), hexes in columns
 * (flat tops, odd columns shifted down), and no grid. A map with no grid keeps invisible squares for fog, walls and
 * doors, but its tokens stand anywhere (fractional cells) and distances are straight lines. Cells are addressed by column x and row y on every grid, so fog, walls,
 * doors and tokens are stored the same way whatever the grid.
 *
 * For squares, `size` is the side of a square. For hexes it is the distance between neighbouring hex centres
 * along a row (hexes in rows) or a column (hexes in columns), which is what a DM measures on the image. With no
 * grid it is the number of pixels per 5 feet.
 */

export type GridKind = "square" | "hex-rows" | "hex-columns" | "none";
export const GRID_KINDS: readonly GridKind[] = ["square", "hex-rows", "hex-columns", "none"];

export interface Grid {
  size: number;
  offsetX: number;
  offsetY: number;
  /** Missing on maps saved before hex grids: square. */
  kind?: GridKind;
}

/** Just what geometry needs from a map. */
export interface GridMap {
  width: number;
  height: number;
  grid: Grid;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const SQRT3 = Math.sqrt(3);
export const gridKind = (m: GridMap): GridKind => m.grid.kind ?? "square";
const isHex = (m: GridMap) => gridKind(m) === "hex-rows" || gridKind(m) === "hex-columns";
/** Tokens stand anywhere and distances are straight lines. */
export const isGridless = (m: GridMap) => gridKind(m) === "none";

/*
 * Hexes in columns are hexes in rows with x and y swapped, so the hex maths is written once, for rows, in a frame
 * where u runs along the row and v down the rows. `frame` converts a map into that frame.
 */
interface Frame {
  s: number;
  /** Hex radius: centre to corner. */
  r: number;
  ou: number;
  ov: number;
  lenU: number;
  lenV: number;
  swap: boolean;
}
function frame(m: GridMap): Frame {
  const swap = gridKind(m) === "hex-columns";
  const s = m.grid.size;
  return {
    s,
    r: s / SQRT3,
    ou: swap ? m.grid.offsetY : m.grid.offsetX,
    ov: swap ? m.grid.offsetX : m.grid.offsetY,
    lenU: swap ? m.height : m.width,
    lenV: swap ? m.width : m.height,
    swap,
  };
}
const toMap = (f: Frame, u: number, v: number): Point => (f.swap ? { x: v, y: u } : { x: u, y: v });
const fromMap = (f: Frame, p: Point): { u: number; v: number } => (f.swap ? { u: p.y, v: p.x } : { u: p.x, v: p.y });
const hexCentre = (f: Frame, cu: number, cv: number) => ({ u: f.ou + f.s / 2 + cu * f.s + (cv & 1 ? f.s / 2 : 0), v: f.ov + f.r + cv * 1.5 * f.r });

/** Columns of cells across the map. */
export function columns(m: GridMap): number {
  if (!isHex(m)) return Math.max(1, Math.ceil((m.width - m.grid.offsetX) / m.grid.size));
  const f = frame(m);
  return Math.max(1, f.swap ? Math.ceil((f.lenV - f.ov) / (1.5 * f.r)) : Math.ceil((f.lenU - f.ou) / f.s));
}

/** Rows of cells down the map. */
export function rows(m: GridMap): number {
  if (!isHex(m)) return Math.max(1, Math.ceil((m.height - m.grid.offsetY) / m.grid.size));
  const f = frame(m);
  return Math.max(1, f.swap ? Math.ceil((f.lenU - f.ou) / f.s) : Math.ceil((f.lenV - f.ov) / (1.5 * f.r)));
}

/** The pixel rectangle of a square. The edge squares include the margin before the grid offset. */
export function cellRect(m: GridMap, x: number, y: number): Rect {
  const { size, offsetX, offsetY } = m.grid;
  const left = x === 0 ? 0 : offsetX + x * size;
  const top = y === 0 ? 0 : offsetY + y * size;
  const right = Math.min(m.width, offsetX + (x + 1) * size);
  const bottom = Math.min(m.height, offsetY + (y + 1) * size);
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
}

/** The centre of a cell, in image pixels. */
export function cellCentre(m: GridMap, x: number, y: number): Point {
  if (!isHex(m)) return { x: m.grid.offsetX + (x + 0.5) * m.grid.size, y: m.grid.offsetY + (y + 0.5) * m.grid.size };
  const f = frame(m);
  const { u: cu, v: cv } = fromMap(f, { x, y });
  const c = hexCentre(f, cu, cv);
  return toMap(f, c.u, c.v);
}

/** The outline of a cell, in image pixels. Squares at the edges include the margin, as in `cellRect`. */
export function cellPolygon(m: GridMap, x: number, y: number): Point[] {
  if (!isHex(m)) {
    const r = cellRect(m, x, y);
    return [
      { x: r.x, y: r.y },
      { x: r.x + r.w, y: r.y },
      { x: r.x + r.w, y: r.y + r.h },
      { x: r.x, y: r.y + r.h },
    ];
  }
  const f = frame(m);
  const { u: cu, v: cv } = fromMap(f, { x, y });
  const c = hexCentre(f, cu, cv);
  return [-90, -30, 30, 90, 150, 210].map((deg) => {
    const a = (deg * Math.PI) / 180;
    return toMap(f, c.u + f.r * Math.cos(a), c.v + f.r * Math.sin(a));
  });
}

/** The bounding box of a cell, clipped to the image. */
export function cellBounds(m: GridMap, x: number, y: number): Rect {
  if (!isHex(m)) return cellRect(m, x, y);
  const pts = cellPolygon(m, x, y);
  const left = Math.max(0, Math.min(...pts.map((p) => p.x)));
  const top = Math.max(0, Math.min(...pts.map((p) => p.y)));
  const right = Math.min(m.width, Math.max(...pts.map((p) => p.x)));
  const bottom = Math.min(m.height, Math.max(...pts.map((p) => p.y)));
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
}

/** The cell under a point in image pixels, clamped to the map's cells. */
export function cellAt(m: GridMap, px: number, py: number): Point {
  return cellLocator(m)(px, py);
}

/**
 * `cellAt` for one map, with the grid's measurements worked out once: for code that looks up many points, such as
 * sight lines. Gives exactly what `cellAt` gives.
 */
export function cellLocator(m: GridMap): (px: number, py: number) => Point {
  const cols = columns(m);
  const index = cellIndexLocator(m);
  return (px, py) => {
    const i = index(px, py);
    return { x: i % cols, y: Math.floor(i / cols) };
  };
}

/** Like `cellLocator`, as a row-major index, and making no objects: for the innermost loops. */
export function cellIndexLocator(m: GridMap): (px: number, py: number) => number {
  const cols = columns(m);
  const rws = rows(m);
  const clamp = (x: number, y: number) => Math.max(0, Math.min(rws - 1, y)) * cols + Math.max(0, Math.min(cols - 1, x));
  if (!isHex(m)) {
    const { size, offsetX, offsetY } = m.grid;
    return (px, py) => clamp(px < offsetX ? 0 : Math.floor((px - offsetX) / size), py < offsetY ? 0 : Math.floor((py - offsetY) / size));
  }
  const f = frame(m);
  return (px, py) => {
    const pu = f.swap ? py : px;
    const pv = f.swap ? px : py;
    // Pixel to axial coordinates, rounded in cube coordinates, then back to offset rows.
    const du = pu - f.ou - f.s / 2;
    const dv = pv - f.ov - f.r;
    const q = ((SQRT3 / 3) * du - dv / 3) / f.r;
    const r = ((2 / 3) * dv) / f.r;
    let rq = Math.round(q);
    let rr = Math.round(r);
    const rs = Math.round(-q - r);
    const eq = Math.abs(rq - q);
    const er = Math.abs(rr - r);
    const es = Math.abs(rs + q + r);
    if (eq > er && eq > es) rq = -rr - rs;
    else if (er > es) rr = -rq - rs;
    const cu = rq + (rr - (rr & 1)) / 2;
    return f.swap ? clamp(rr, cu) : clamp(cu, rr);
  };
}

const axial = (m: GridMap, c: Point) => {
  const f = frame(m);
  const { u, v } = fromMap(f, c);
  return { q: u - (v - (v & 1)) / 2, r: v };
};

/**
 * Steps between two cells. On squares a diagonal step counts as one (the SRD's rule); on hexes every neighbour
 * is one step; with no grid it is the straight-line distance, in cells, and need not be whole.
 */
export function cellDistance(m: GridMap, a: Point, b: Point): number {
  if (isGridless(m)) return Math.hypot(a.x - b.x, a.y - b.y);
  if (!isHex(m)) return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const p = axial(m, a);
  const q = axial(m, b);
  const dq = p.q - q.q;
  const dr = p.r - q.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

/** An SVG path of every cell outline, for drawing hex grids in one element. */
export function gridPath(m: GridMap): string {
  const parts: string[] = [];
  for (let y = 0; y < rows(m); y++) {
    for (let x = 0; x < columns(m); x++) parts.push(polygonPath(cellPolygon(m, x, y)));
  }
  return parts.join("");
}

/**
 * One SVG path covering a set of cells (row-major indexes), for fog and darkness. Neighbouring cells along a row
 * (along a column for hexes in columns) are merged into one outline, so a big area is a few hundred edges rather
 * than six per cell; the area covered is the same as drawing every `cellPolygon`. Squares at the map's edges
 * include the margin, as in `cellRect`.
 */
export function cellsPath(m: GridMap, cells: Iterable<number>): string {
  const cols = columns(m);
  const total = cols * rows(m);
  const parts: string[] = [];
  if (!isHex(m)) {
    const sorted = [...new Set(cells)].filter((i) => i >= 0 && i < total).sort((a, b) => a - b);
    for (let k = 0; k < sorted.length; ) {
      const start = sorted[k]!;
      let end = start;
      while (k + 1 < sorted.length && sorted[k + 1] === end + 1 && (end + 1) % cols !== 0) end = sorted[++k]!;
      k++;
      const y = Math.floor(start / cols);
      const a = cellRect(m, start % cols, y);
      const b = cellRect(m, end % cols, y);
      parts.push(polygonPath([{ x: a.x, y: a.y }, { x: b.x + b.w, y: a.y }, { x: b.x + b.w, y: a.y + a.h }, { x: a.x, y: a.y + a.h }]));
    }
    return parts.join("");
  }
  // Hexes: runs along u in the hex frame (a row of hexes in rows, a column of hexes in columns).
  const f = frame(m);
  const runs = new Map<number, number[]>();
  for (const i of new Set(cells)) {
    if (i < 0 || i >= total) continue;
    const { u, v } = fromMap(f, { x: i % cols, y: Math.floor(i / cols) });
    if (!runs.has(v)) runs.set(v, []);
    runs.get(v)!.push(u);
  }
  const corner = (cu: number, cv: number, deg: number) => {
    const c = hexCentre(f, cu, cv);
    const a = (deg * Math.PI) / 180;
    return toMap(f, c.u + f.r * Math.cos(a), c.v + f.r * Math.sin(a));
  };
  for (const cv of [...runs.keys()].sort((a, b) => a - b)) {
    const us = runs.get(cv)!.sort((a, b) => a - b);
    for (let k = 0; k < us.length; ) {
      const start = us[k]!;
      let end = start;
      while (k + 1 < us.length && us[k + 1] === end + 1) end = us[++k]!;
      k++;
      // Upper left, then the top and upper right corner of each hex, the lower right of the last, then back
      // along the bottom: neighbours in a run share their side, so it is left out.
      const pts: Point[] = [corner(start, cv, 210)];
      for (let u = start; u <= end; u++) pts.push(corner(u, cv, -90), corner(u, cv, -30));
      pts.push(corner(end, cv, 30));
      for (let u = end; u >= start; u--) pts.push(corner(u, cv, 90), corner(u, cv, 150));
      parts.push(polygonPath(pts));
    }
  }
  return parts.join("");
}

/**
 * `gridPath` cut into blocks of `block` by `block` cells: the same outlines, as several paths, so a renderer can
 * skip the blocks outside what it is drawing instead of walking every cell's outline for each part of the screen.
 */
export function gridPaths(m: GridMap, block = 8): string[] {
  const out: string[] = [];
  for (let by = 0; by < rows(m); by += block) {
    for (let bx = 0; bx < columns(m); bx += block) {
      const parts: string[] = [];
      for (let y = by; y < Math.min(rows(m), by + block); y++) {
        for (let x = bx; x < Math.min(columns(m), bx + block); x++) parts.push(polygonPath(cellPolygon(m, x, y)));
      }
      out.push(parts.join(""));
    }
  }
  return out;
}

export const polygonPath = (pts: Point[]) => `M${pts.map((p) => `${round(p.x)} ${round(p.y)}`).join("L")}Z`;
const round = (n: number) => Math.round(n * 10) / 10;

/** The cell a token stands in. Tokens on a map with no grid can sit between cells; elsewhere this is the token's cell. */
export const tokenCell = (p: Point): Point => ({ x: Math.round(p.x), y: Math.round(p.y) });

/** Where a token may stand for a point on the image: a cell, or on a map with no grid any point, to 1/100 of a cell. */
export function tokenSpotAt(m: GridMap, px: number, py: number): Point {
  if (!isGridless(m)) return cellAt(m, px, py);
  const r = (n: number, max: number) => Math.round(Math.max(0, Math.min(max, n)) * 100) / 100;
  return { x: r((px - m.grid.offsetX) / m.grid.size - 0.5, columns(m) - 1), y: r((py - m.grid.offsetY) / m.grid.size - 0.5, rows(m) - 1) };
}
