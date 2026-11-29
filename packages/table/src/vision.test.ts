/**
 * The cached and range-limited sight, tile and darkness code gives exactly what the plain versions it replaced
 * gave. The plain versions are kept here as references and run on random maps of every grid kind, then through a
 * game's worth of changes so the caches have to notice each one.
 */
import { describe, expect, it } from "vitest";
import {
  canSee,
  cellAt,
  cellCentre,
  cellDistance,
  cellLocator,
  cellPolygon,
  cellsPath,
  columns,
  cycleDoor,
  explore,
  gridPath,
  gridPaths,
  litCells,
  movePlayerToken,
  partyVision,
  polygonPath,
  publicMap,
  rows,
  saveToken,
  setDark,
  setExplore,
  setGrid,
  setRevealed,
  setTokenSight,
  setWalls,
  tilePlan,
  tileColumns,
  tileRows,
  tokenCell,
  toggleLight,
  type GridKind,
  type HostCampaign,
  type MapScene,
} from "./index.js";

// ---------- the plain versions, as they were before caching ----------

const refBlocks = (m: MapScene, i: number) => (m.walls ?? []).includes(i) || (m.doors ?? []).some((d) => d.index === i && !d.open);

function refCanSee(m: MapScene, from: { x: number; y: number }, to: { x: number; y: number }): boolean {
  const cols = columns(m);
  if ((m.grid.kind ?? "square") !== "square") {
    const a = cellCentre(m, from.x, from.y);
    const b = cellCentre(m, to.x, to.y);
    const n = Math.max(1, cellDistance(m, from, to) * 4);
    for (let s = 1; s < n; s++) {
      const c = cellAt(m, a.x + ((b.x - a.x) * s) / n, a.y + ((b.y - a.y) * s) / n);
      if ((c.x === from.x && c.y === from.y) || (c.x === to.x && c.y === to.y)) continue;
      if (refBlocks(m, c.y * cols + c.x)) return false;
    }
    return true;
  }
  const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) * 4;
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const x = Math.floor(from.x + 0.5 + (to.x - from.x) * t);
    const y = Math.floor(from.y + 0.5 + (to.y - from.y) * t);
    if ((x === from.x && y === from.y) || (x === to.x && y === to.y)) continue;
    if (refBlocks(m, y * cols + x)) return false;
  }
  return true;
}

function refLitCells(m: MapScene): Set<number> {
  const cols = columns(m);
  const sources = [...(m.lights ?? []), ...m.tokens.filter((t) => (t.light ?? 0) > 0).map((t) => ({ ...tokenCell(t), radius: t.light! }))];
  const out = new Set<number>();
  for (const l of sources) {
    const r = Math.ceil(l.radius);
    for (let y = Math.max(0, l.y - r * 2); y <= Math.min(rows(m) - 1, l.y + r * 2); y++) {
      for (let x = Math.max(0, l.x - r * 2); x <= Math.min(cols - 1, l.x + r * 2); x++) {
        const i = y * cols + x;
        if (out.has(i) || cellDistance(m, l, { x, y }) > l.radius) continue;
        if (refCanSee(m, l, { x, y })) out.add(i);
      }
    }
  }
  return out;
}

function refPartyVision(m: MapScene): number[] {
  const cols = columns(m);
  const radius = m.explore?.radius ?? 0;
  const lit = m.dark ? refLitCells(m) : null;
  const out = new Set<number>();
  for (const token of m.tokens.filter((x) => x.memberId)) {
    const t = tokenCell(token);
    const dark = token.darkvision ?? 0;
    for (let y = 0; y < rows(m); y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (out.has(i)) continue;
        const d = cellDistance(m, t, { x, y });
        if (radius && d > radius) continue;
        if (lit && !lit.has(i) && d > dark) continue;
        if (refCanSee(m, t, { x, y })) out.add(i);
      }
    }
  }
  return [...out];
}

function refTileVersions(m: MapScene) {
  const tiles: { tx: number; ty: number; version: string }[] = [];
  for (let ty = 0; ty < tileRows(m); ty++) {
    for (let tx = 0; tx < tileColumns(m); tx++) {
      const tile = { x: tx * 512, y: ty * 512, w: Math.min(512, m.width - tx * 512), h: Math.min(512, m.height - ty * 512) };
      const open: number[] = [];
      const shown = new Set(m.revealed);
      for (let y = 0; y < rows(m); y++) {
        for (let x = 0; x < columns(m); x++) {
          const i = y * columns(m) + x;
          if (!shown.has(i)) continue;
          const pts = cellPolygon(m, x, y);
          const b = { x: Math.max(0, Math.min(...pts.map((p) => p.x))), y: Math.max(0, Math.min(...pts.map((p) => p.y))), r: Math.min(m.width, Math.max(...pts.map((p) => p.x))), b: Math.min(m.height, Math.max(...pts.map((p) => p.y))) };
          if (Math.min(b.r, tile.x + tile.w) > Math.max(b.x, tile.x) && Math.min(b.b, tile.y + tile.h) > Math.max(b.y, tile.y)) open.push(i);
        }
      }
      if (open.length) tiles.push({ tx, ty, version: open.join(".") });
    }
  }
  return tiles;
}

function refPublicSeenAndTokens(m: MapScene, viewer: string | null) {
  const revealed = new Set(m.revealed);
  const seen = m.dark ? refPartyVision(m).filter((i) => revealed.has(i)).sort((a, b) => a - b) : null;
  const seenSet = seen ? new Set(seen) : null;
  const cols = columns(m);
  const tokens = m.tokens.filter((t) => {
    if (viewer !== null && t.memberId === viewer) return true;
    if (t.hidden) return false;
    const { x, y } = tokenCell(t);
    if (!m.revealed.includes(y * cols + x)) return false;
    return !seenSet || t.memberId !== null || seenSet.has(y * cols + x);
  });
  return { seen, tokens: tokens.map((t) => t.id) };
}

// ---------- random maps ----------

function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomMap(seed: number, kind: GridKind): MapScene {
  const rand = random(seed);
  const int = (n: number) => Math.floor(rand() * n);
  const size = 40 + int(40);
  const grid = { size, offsetX: int(size), offsetY: int(size), kind };
  const width = 600 + int(900);
  const height = 600 + int(900);
  const shape = { width, height, grid };
  const cols = columns(shape);
  const rws = rows(shape);
  const n = cols * rws;
  const cell = () => ({ x: int(cols), y: int(rws) });
  const spot = () => (kind === "none" ? { x: Math.round(rand() * (cols - 1) * 100) / 100, y: Math.round(rand() * (rws - 1) * 100) / 100 } : cell());
  const walls = [...new Set(Array.from({ length: int(n / 5) }, () => int(n)))];
  const doors = [...new Set(Array.from({ length: int(8) }, () => int(n)))].map((index) => ({ index, open: rand() < 0.4 }));
  return {
    id: "m",
    name: "Random",
    width,
    height,
    grid,
    revealed: [...new Set(Array.from({ length: int(n) }, () => int(n)))],
    walls,
    doors,
    tokens: Array.from({ length: 6 + int(10) }, (_, i) => ({
      id: `t${i}`,
      name: `T${i}`,
      ...spot(),
      memberId: i < 3 ? `p${i}` : null,
      hidden: rand() < 0.2,
      color: "#C9973F",
      ...(rand() < 0.3 ? { light: 1 + int(6) } : {}),
      ...(i < 3 && rand() < 0.5 ? { darkvision: 1 + int(6) } : {}),
    })),
    lights: Array.from({ length: int(5) }, (_, i) => ({ id: `l${i}`, ...cell(), radius: 1 + int(7) })),
    explore: { on: true, radius: rand() < 0.5 ? 0 : 1 + int(8) },
    dark: rand() < 0.6,
    pins: [],
  };
}

const KINDS: GridKind[] = ["square", "hex-rows", "hex-columns", "none"];

function expectSame(m: MapScene) {
  expect(partyVision(m)).toEqual([...refPartyVision(m)].sort((a, b) => a - b));
  expect([...litCells(m)].sort((a, b) => a - b)).toEqual([...refLitCells(m)].sort((a, b) => a - b));
  const tiles = publicMap(m, null).tiles;
  expect(tiles).toEqual(refTileVersions(m));
  for (const t of tiles) expect(tilePlan(m, t.tx, t.ty).version).toBe(t.version);
  for (const viewer of [null, "p0", "p1"]) {
    const pub = publicMap(m, viewer);
    const ref = refPublicSeenAndTokens(m, viewer);
    expect(pub.seen).toEqual(ref.seen);
    expect(pub.tokens.map((t) => t.id)).toEqual(ref.tokens);
  }
}

describe("cached sight gives the same answers as the plain version", () => {
  for (const kind of KINDS) {
    it(`on random maps with ${kind} grids`, () => {
      for (let seed = 1; seed <= 12; seed++) {
        const m = randomMap(seed * 31 + kind.length, kind);
        expectSame(m);
        // Asked again, from the caches.
        expectSame(m);
        const rand = random(seed);
        for (let k = 0; k < 40; k++) {
          const from = { x: Math.floor(rand() * columns(m)), y: Math.floor(rand() * rows(m)) };
          const to = { x: Math.floor(rand() * columns(m)), y: Math.floor(rand() * rows(m)) };
          expect(canSee(m, from, to)).toBe(refCanSee(m, from, to));
        }
      }
    });
  }

  it("notices every change in play: moves, walls, doors, lights, torches, darkvision, the dark and the grid", () => {
    for (const kind of KINDS) {
      const m0 = randomMap(kind.length * 977, kind);
      let c: HostCampaign = { id: "c", name: "C", room: "r", key: "k", members: {}, rolls: [], maps: [m0], activeMapId: "m", seen: {}, createdAt: "", updatedAt: "" };
      const m = () => c.maps![0]!;
      const rand = random(kind.length);
      const cell = () => ({ x: Math.floor(rand() * columns(m())), y: Math.floor(rand() * rows(m())) });
      const steps: ((c: HostCampaign) => HostCampaign)[] = [
        (c) => {
          const p = m().tokens.find((t) => t.memberId === "p0")!;
          const to = cell();
          return movePlayerToken(c, "p0", p.id, to.x, to.y) ?? c;
        },
        (c) => explore(saveToken(c, "m", { ...m().tokens[4]!, ...cell() }), "m"),
        (c) => explore(setWalls(c, "m", [cell(), cell(), cell()], rand() < 0.6), "m"),
        (c) => {
          const d = m().doors?.[0];
          return d ? cycleDoor(c, "m", d.index % columns(m()), Math.floor(d.index / columns(m()))) : cycleDoor(c, "m", cell().x, cell().y);
        },
        (c) => toggleLight(c, "m", { id: `l${rand()}`, ...cell(), radius: 1 + Math.floor(rand() * 6) }),
        (c) => setTokenSight(c, "m", m().tokens[1]!.id, { light: Math.floor(rand() * 5), darkvision: Math.floor(rand() * 5) }),
        (c) => setDark(c, "m", !m().dark),
        (c) => setExplore(c, "m", { on: true, radius: Math.floor(rand() * 6) }),
        (c) => setRevealed(c, "m", [cell(), cell(), cell(), cell()], rand() < 0.5),
      ];
      for (let k = 0; k < 60; k++) {
        c = steps[Math.floor(rand() * steps.length)]!(c);
        expectSame(m());
      }
      // A new grid starts the fog, walls and doors over: the caches must not answer for the old one.
      c = setGrid(c, "m", { ...m().grid, size: m().grid.size + 7 });
      c = setWalls(c, "m", [cell(), cell()], true);
      expectSame(m());
    }
  }, 30_000); // about 2 s here, slower when the build runs alongside
});

describe("darkness and fog drawn as merged runs", () => {
  /** Rasterises a path's even-odd fill on a coarse grid of sample points. */
  function inside(d: string, px: number, py: number): boolean {
    let crossings = 0;
    for (const poly of d.split("Z").filter(Boolean)) {
      const pts = poly.replace(/^M/, "").split("L").map((p) => p.trim().split(" ").map(Number) as [number, number]);
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i]!;
        const [xj, yj] = pts[j]!;
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) crossings++;
      }
    }
    return crossings % 2 === 1;
  }

  for (const kind of KINDS) {
    it(`covers exactly the cells' own outlines on ${kind} grids`, () => {
      const m = randomMap(kind.length * 13, kind);
      const rand = random(7);
      const cells = Array.from({ length: 200 }, () => Math.floor(rand() * columns(m) * rows(m)));
      const merged = cellsPath(m, cells);
      const plain = [...new Set(cells)].map((i) => polygonPath(cellPolygon(m, i % columns(m), Math.floor(i / columns(m))))).join("");
      expect(merged.split("Z").length).toBeLessThanOrEqual(plain.split("Z").length);
      // Sample points away from cell edges (rounding to 0.1 pixel can differ right on an edge).
      const at = cellLocator(m);
      let checked = 0;
      for (let py = 1.37; py < m.height; py += 9.1) {
        for (let px = 2.71; px < m.width; px += 9.3) {
          const c = at(px, py);
          const centre = cellCentre(m, c.x, c.y);
          if (Math.hypot(px - centre.x, py - centre.y) > m.grid.size * 0.4) continue;
          expect(inside(merged, px, py)).toBe(inside(plain, px, py));
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(100);
    }, 30_000); // checks every pixel of 200 cells: about 3 s here, slower on CI runners
  }
});

describe("the hex grid in blocks", () => {
  it("draws every cell outline exactly once, as the single path did", () => {
    for (const kind of KINDS) {
      const m = randomMap(kind.length * 5, kind);
      const outlines = (d: string) => d.split("Z").filter(Boolean).sort();
      expect(outlines(gridPaths(m, 5).join(""))).toEqual(outlines(gridPath(m)));
    }
  });
});
