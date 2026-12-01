/**
 * The battle map maker (ADR 0010): the DM paints a map square by square — walls, doors, floors, water — and places
 * things on it, and Mimic Box draws the picture from that plan with the same code that draws the demo maps. Walls
 * and pillars become the squares that block sight and doors the doors that open, so a made map needs no lining up.
 * The plan stays with the map, so it can be opened here again and changed.
 *
 * Loaded only when the DM opens it.
 */
import { addMap, type MapScene } from "@mimicbox/table";
import { newId } from "@mimicbox/ruleset-dnd5e";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { cutMap } from "../lib/mapImages";
import { decorPreview, GROUND, mapSvg } from "./demo/draw";
import { DECOR_KINDS, doorCells, wallCells, type Decor, type DecorKind, type DemoLayout, type Terrain } from "./demo/layouts";
import { saveTiles, type StudioCampaign } from "./store";

/** Pixels per square in a made map's picture. */
const CELL = 64;
const SIZE_MAX = 60;

const TERRAIN_NAMES: [Terrain, string][] = [
  ["#", "Wall"],
  ["o", "Pillar"],
  ["D", "Door"],
  [".", "Flagstones"],
  ["=", "Wooden floor"],
  ["c", "Cobbles"],
  ["a", "Packed earth"],
  [",", "Cave floor"],
  ["q", "Quay stones"],
  ["p", "Pier planks"],
  ["~", "Water"],
  ["S", "Stairs"],
  ["g", "Grass"],
  ["s", "Sand"],
  ["n", "Snow"],
  ["l", "Lava"],
];
const DECOR_NAMES: Record<DecorKind, string> = {
  crate: "Crate",
  barrel: "Barrel",
  sacks: "Sacks",
  chest: "Chest",
  table: "Round table",
  stool: "Stool",
  desk: "Desk",
  counter: "Counter",
  shelf: "Shelves",
  bed: "Bed",
  rug: "Rug",
  hearth: "Hearth",
  brazier: "Brazier",
  lamppost: "Lamppost",
  trapdoor: "Trapdoor",
  rubble: "Rubble",
  bollard: "Bollard",
  rope: "Coil of rope",
  net: "Fishing net",
  boat: "Rowing boat",
  lens: "Great lens",
  glow: "Eerie glow",
  tree: "Tree",
  pine: "Pine",
  bush: "Bush",
  boulder: "Boulder",
  campfire: "Campfire",
  tent: "Tent",
  well: "Well",
  fence: "Fence",
  cart: "Cart",
  statue: "Statue",
  grave: "Grave",
};
/** Things that give light: on a dark map they become its lights, with this reach in squares. */
const LIGHT_FROM: Partial<Record<DecorKind, number>> = { lamppost: 4, brazier: 4, campfire: 6, hearth: 3, lens: 8, glow: 2 };
/** How big a new one is, in squares. */
const DECOR_SIZE: Partial<Record<DecorKind, [number, number]>> = { desk: [2, 1], counter: [3, 1], shelf: [1, 3], bed: [1, 2], rug: [3, 2], hearth: [2, 1], net: [3, 1], boat: [4, 2], lens: [2, 2], tree: [2, 2], tent: [2, 2], fence: [3, 1], cart: [2, 1] };
const BLOCKING: readonly Terrain[] = ["#", "o"];

type Tool = { kind: "terrain"; t: Terrain } | { kind: "decor"; k: DecorKind } | { kind: "select" };
interface Draft {
  plan: string[];
  decor: Decor[];
}

/** A new plan: town streets, or a cave ringed with rock. */
function blankPlan(cols: number, rows: number, look: "town" | "under"): string[] {
  return Array.from({ length: rows }, (_, y) => (look === "town" ? "c".repeat(cols) : Array.from({ length: cols }, (_, x) => (x === 0 || y === 0 || x === cols - 1 || y === rows - 1 ? "#" : ",")).join("")));
}
/** The plan at a new size: cut down, or grown with the ground most of it is. */
function resizePlan(plan: string[], cols: number, rows: number): string[] {
  const counts = new Map<string, number>();
  for (const row of plan) for (const ch of row) if (!BLOCKING.includes(ch as Terrain) && ch !== "D") counts.set(ch, (counts.get(ch) ?? 0) + 1);
  const fill = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ".";
  return Array.from({ length: rows }, (_, y) => {
    const row = plan[y] ?? "";
    return (row.slice(0, cols) + fill.repeat(Math.max(0, cols - row.length))).slice(0, cols);
  });
}
const setCell = (plan: string[], x: number, y: number, t: string) => plan.map((row, j) => (j === y ? row.slice(0, x) + t + row.slice(x + 1) : row));
const decorAt = (decor: Decor[], x: number, y: number) => {
  for (let i = decor.length - 1; i >= 0; i--) {
    const d = decor[i]!;
    if (x >= d.x && y >= d.y && x < d.x + (d.w ?? 1) && y < d.y + (d.h ?? 1)) return i;
  }
  return -1;
};
const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export default function MapMaker({
  map,
  update,
  onTilesChanged,
  onDone,
}: {
  /** A made map to change, or null for a new one. */
  map: MapScene | null;
  update: (fn: (c: StudioCampaign) => StudioCampaign) => void;
  onTilesChanged: (mapId: string) => void;
  /** Closed: with the map's id when it was saved. */
  onDone: (savedId: string | null) => void;
}) {
  const [name, setName] = useState(map?.name ?? "New map");
  const [look, setLook] = useState<"town" | "under">(map?.made?.look ?? "town");
  const [dark, setDark] = useState(map?.dark ?? false);
  const [draft, setDraft] = useState<Draft>(() => (map?.made ? { plan: map.made.plan, decor: map.made.decor as Decor[] } : { plan: blankPlan(24, 16, "town"), decor: [] }));
  const cols = draft.plan[0]!.length;
  const rows = draft.plan.length;
  const [size, setSize] = useState({ cols: String(cols), rows: String(rows) });
  const [tool, setTool] = useState<Tool>({ kind: "terrain", t: "#" });
  const [boxMode, setBoxMode] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [undo, setUndo] = useState<Draft[]>([]);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const seed = useMemo(() => Math.floor(Math.random() * 1e9), []);
  const layout = (d: Draft): DemoLayout => ({ key: map?.id ?? "new", seed, name, look, cell: CELL, plan: d.plan, decor: d.decor, lights: [], pins: [], dark: false, explore: 0 });

  // The picture, redrawn a moment after the plan stops changing.
  const [preview, setPreview] = useState(() => svgUrl(mapSvg(layout(draft))));
  useEffect(() => {
    const t = setTimeout(() => setPreview(svgUrl(mapSvg(layout(draft)))), 120);
    return () => clearTimeout(t);
  }, [draft, look]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (next: Draft) => {
    setUndo((u) => [...u.slice(-40), draft]);
    setDraft(next);
  };

  // Painting: a drag paints each square it crosses, or with Fill a box, from where it starts to where it ends.
  const surface = useRef<SVGSVGElement>(null);
  const [stroke, setStroke] = useState<{ start: { x: number; y: number }; end: { x: number; y: number }; before: Draft; move?: { index: number; dx: number; dy: number } } | null>(null);
  const cellAt = (e: PointerEvent) => {
    const r = surface.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(cols - 1, Math.floor(((e.clientX - r.left) / r.width) * cols))), y: Math.max(0, Math.min(rows - 1, Math.floor(((e.clientY - r.top) / r.height) * rows))) };
  };
  function down(e: PointerEvent<SVGSVGElement>) {
    const c = cellAt(e);
    if (tool.kind === "decor") {
      const [w, h] = DECOR_SIZE[tool.k] ?? [1, 1];
      const placed: Decor = { kind: tool.k, x: Math.min(c.x, cols - w), y: Math.min(c.y, rows - h), ...(w > 1 ? { w } : {}), ...(h > 1 ? { h } : {}) };
      change({ ...draft, decor: [...draft.decor, placed] });
      setSelected(draft.decor.length);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool.kind === "select") {
      const i = decorAt(draft.decor, c.x, c.y);
      setSelected(i >= 0 ? i : null);
      if (i >= 0) setStroke({ start: c, end: c, before: draft, move: { index: i, dx: c.x - draft.decor[i]!.x, dy: c.y - draft.decor[i]!.y } });
      return;
    }
    setStroke({ start: c, end: c, before: draft });
    if (!boxMode) setDraft({ ...draft, plan: setCell(draft.plan, c.x, c.y, tool.t) });
  }
  function moveOver(e: PointerEvent<SVGSVGElement>) {
    if (!stroke) return;
    const c = cellAt(e);
    if (c.x === stroke.end.x && c.y === stroke.end.y) return;
    setStroke({ ...stroke, end: c });
    if (stroke.move) {
      const d = draft.decor[stroke.move.index]!;
      const x = Math.max(0, Math.min(cols - (d.w ?? 1), c.x - stroke.move.dx));
      const y = Math.max(0, Math.min(rows - (d.h ?? 1), c.y - stroke.move.dy));
      setDraft({ ...draft, decor: draft.decor.map((x0, i) => (i === stroke.move!.index ? { ...x0, x, y } : x0)) });
    } else if (tool.kind === "terrain" && !boxMode) {
      // Every square between the last and this one, so a quick stroke leaves no gaps.
      let plan = draft.plan;
      const steps = Math.max(Math.abs(c.x - stroke.end.x), Math.abs(c.y - stroke.end.y));
      for (let i = 1; i <= steps; i++) plan = setCell(plan, Math.round(stroke.end.x + ((c.x - stroke.end.x) * i) / steps), Math.round(stroke.end.y + ((c.y - stroke.end.y) * i) / steps), tool.t);
      setDraft({ ...draft, plan });
    }
  }
  function up() {
    if (!stroke) return;
    if (tool.kind === "terrain" && boxMode) {
      const [x0, x1] = [Math.min(stroke.start.x, stroke.end.x), Math.max(stroke.start.x, stroke.end.x)];
      const [y0, y1] = [Math.min(stroke.start.y, stroke.end.y), Math.max(stroke.start.y, stroke.end.y)];
      const plan = draft.plan.map((row, y) => (y < y0 || y > y1 ? row : row.slice(0, x0) + tool.t.repeat(x1 - x0 + 1) + row.slice(x1 + 1)));
      setUndo((u) => [...u.slice(-40), stroke.before]);
      setDraft({ ...draft, plan });
    } else if (JSON.stringify(stroke.before) !== JSON.stringify(draft)) setUndo((u) => [...u.slice(-40), stroke.before]);
    setStroke(null);
  }

  const sel = selected !== null ? draft.decor[selected] : undefined;
  const editSel = (patch: Partial<Decor>) => {
    if (selected === null || !sel) return;
    const next = { ...sel, ...patch };
    next.w = Math.max(1, Math.min(12, next.w ?? 1));
    next.h = Math.max(1, Math.min(12, next.h ?? 1));
    next.x = Math.min(next.x, cols - next.w);
    next.y = Math.min(next.y, rows - next.h);
    change({ ...draft, decor: draft.decor.map((d, i) => (i === selected ? next : d)) });
  };

  function applySize() {
    const c = Math.max(4, Math.min(SIZE_MAX, Math.round(Number(size.cols)) || cols));
    const r = Math.max(4, Math.min(SIZE_MAX, Math.round(Number(size.rows)) || rows));
    setSize({ cols: String(c), rows: String(r) });
    change({ plan: resizePlan(draft.plan, c, r), decor: draft.decor.filter((d) => d.x + (d.w ?? 1) <= c && d.y + (d.h ?? 1) <= r) });
  }

  async function save() {
    setSaving(true);
    setProblem(null);
    try {
      const l = layout(draft);
      const { width, height, tiles } = await cutMap(new File([mapSvg(l)], "map.svg", { type: "image/svg+xml" }));
      const scale = width / (cols * CELL);
      const id = map?.id ?? newId();
      await saveTiles(id, tiles);
      const walls = wallCells(l);
      const made = { look, plan: draft.plan, decor: draft.decor };
      // Lamps, braziers, fires and glows light a dark map; lights placed by hand in play are kept.
      const madeLights = draft.decor.flatMap((d, i) => (LIGHT_FROM[d.kind] ? [{ id: `made-light-${i}`, x: d.x + Math.floor(((d.w ?? 1) - 1) / 2), y: d.y + Math.floor(((d.h ?? 1) - 1) / 2), radius: LIGHT_FROM[d.kind]! }] : []));
      const grid = { size: CELL * scale, offsetX: 0, offsetY: 0, kind: "square" as const };
      const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < cols && y < rows;
      if (map) {
        const sameSize = map.made && map.made.plan.length === rows && map.made.plan[0]!.length === cols;
        const wasOpen = new Set((map.doors ?? []).filter((d) => d.open).map((d) => d.index));
        update((c) => ({
          ...c,
          maps: (c.maps ?? []).map((m) =>
            m.id !== id
              ? m
              : {
                  ...m,
                  name: name.trim().slice(0, 60) || "Map",
                  width,
                  height,
                  grid,
                  revealed: sameSize ? m.revealed : [],
                  walls,
                  doors: doorCells(l).map((d) => ({ ...d, open: Boolean(sameSize && wasOpen.has(d.index)) })),
                  tokens: m.tokens.map((t) => ({ ...t, x: Math.min(t.x, cols - 1), y: Math.min(t.y, rows - 1) })),
                  pins: (m.pins ?? []).filter((p) => inside(p.x, p.y)),
                  lights: [...(m.lights ?? []).filter((p) => !p.id.startsWith("made-light-") && inside(p.x, p.y)), ...madeLights],
                  dark,
                  made,
                },
          ),
        }));
      } else {
        const scene: MapScene = { id, name: name.trim().slice(0, 60) || "Map", width, height, grid, revealed: [], tokens: [], walls, doors: doorCells(l), lights: madeLights, dark, made };
        update((c) => ({ ...c, ...addMap(c, scene) }));
      }
      onTilesChanged(id);
      onDone(id);
    } catch (e) {
      setProblem(e instanceof Error && e.message ? e.message : "The map couldn't be drawn. Try again.");
      setSaving(false);
    }
  }

  const W = cols * CELL;
  const H = rows * CELL;
  const box = stroke && tool.kind === "terrain" && boxMode ? stroke : null;
  const palette = useMemo(() => Object.fromEntries(DECOR_KINDS.map((k) => [k, svgUrl(decorPreview(k, look))])), [look]);
  return (
    <section className="section map-maker" aria-label="Map maker">
      <div className="spread">
        <h2>{map ? `Change ${map.name}` : "Make a map"}</h2>
        <div className="row">
          <button className="btn" disabled={!undo.length} onClick={() => {
            setDraft(undo[undo.length - 1]!);
            setUndo(undo.slice(0, -1));
            setSelected(null);
          }}>
            Undo
          </button>
          <button className="btn" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={saving} onClick={() => void save()}>
            {saving ? "Drawing the map…" : "Save the map"}
          </button>
        </div>
      </div>
      {problem && <p className="notice">{problem}</p>}
      <div className="map-maker-body">
        <div className="map-maker-tools">
          <label className="field">
            <span>Name</span>
            <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <div role="group" aria-label="Walls look like" className="row" style={{ gap: 6 }}>
            <button type="button" className="chip" aria-pressed={look === "town"} onClick={() => setLook("town")}>
              Timber and plaster
            </button>
            <button type="button" className="chip" aria-pressed={look === "under"} onClick={() => setLook("under")}>
              Rock
            </button>
          </div>
          <label className="row" style={{ alignItems: "center", gap: 8, minHeight: 44 }}>
            <input type="checkbox" checked={dark} onChange={(e) => setDark(e.target.checked)} />
            <span>A dark map: the party sees only what light reaches. Lamps, braziers, fires and glows give light.</span>
          </label>
          <div className="row" style={{ alignItems: "end", gap: 6 }}>
            <label className="field" style={{ width: 80 }}>
              <span>Across</span>
              <input className="input" inputMode="numeric" value={size.cols} onChange={(e) => setSize({ ...size, cols: e.target.value })} />
            </label>
            <label className="field" style={{ width: 80 }}>
              <span>Down</span>
              <input className="input" inputMode="numeric" value={size.rows} onChange={(e) => setSize({ ...size, rows: e.target.value })} />
            </label>
            <button type="button" className="btn" onClick={applySize}>
              Resize
            </button>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Squares across and down, 4 to {SIZE_MAX}. Each square is 5 feet.
          </p>
          <h3>Ground</h3>
          <div role="group" aria-label="Ground" className="maker-swatches">
            {TERRAIN_NAMES.map(([t, label]) => (
              <button key={t} type="button" className="maker-swatch" aria-pressed={tool.kind === "terrain" && tool.t === t} onClick={() => setTool({ kind: "terrain", t })}>
                <span className={`maker-ground maker-ground-${t === "#" ? "wall" : t === "o" ? "pillar" : t === "D" ? "door" : "floor"}`} style={{ background: GROUND[t] }} />
                {label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="How to paint" className="row" style={{ gap: 6 }}>
            <button type="button" className="chip" aria-pressed={!boxMode} onClick={() => setBoxMode(false)}>
              Brush
            </button>
            <button type="button" className="chip" aria-pressed={boxMode} onClick={() => setBoxMode(true)}>
              Fill a box
            </button>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Walls, pillars and closed doors block sight in play. Doors open and close as they do on any map.
          </p>
          <h3>Things</h3>
          <div role="group" aria-label="Things" className="maker-swatches">
            <button type="button" className="maker-swatch" aria-pressed={tool.kind === "select"} onClick={() => setTool({ kind: "select" })}>
              <span className="maker-ground" aria-hidden="true">
                ↖
              </span>
              Move or change
            </button>
            {DECOR_KINDS.map((k) => (
              <button key={k} type="button" className="maker-swatch" aria-pressed={tool.kind === "decor" && tool.k === k} onClick={() => setTool({ kind: "decor", k })}>
                <img src={palette[k]} alt="" width={32} height={32} />
                {DECOR_NAMES[k]}
              </button>
            ))}
          </div>
          {sel && (
            <div className="map-maker-selected stack" role="group" aria-label={`${DECOR_NAMES[sel.kind]}, selected`}>
              <b>{DECOR_NAMES[sel.kind]}</b>
              <div className="row" style={{ gap: 6 }}>
                <button type="button" className="btn" onClick={() => editSel({ turn: (((sel.turn ?? 0) + 1) % 4) as 0 | 1 | 2 | 3, w: sel.h, h: sel.w })}>
                  Turn
                </button>
                <button type="button" className="btn" onClick={() => editSel({ w: (sel.w ?? 1) + 1 })}>
                  Wider
                </button>
                <button type="button" className="btn" onClick={() => editSel({ w: (sel.w ?? 1) - 1 })}>
                  Narrower
                </button>
                <button type="button" className="btn" onClick={() => editSel({ h: (sel.h ?? 1) + 1 })}>
                  Longer
                </button>
                <button type="button" className="btn" onClick={() => editSel({ h: (sel.h ?? 1) - 1 })}>
                  Shorter
                </button>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => {
                    change({ ...draft, decor: draft.decor.filter((_, i) => i !== selected) });
                    setSelected(null);
                  }}
                >
                  Remove it
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="map-maker-canvas">
          <p className="muted small" style={{ margin: "0 0 6px" }}>
            {tool.kind === "terrain" ? (boxMode ? "Drag from one corner to the other to fill a box." : "Drag across squares to paint them.") : tool.kind === "decor" ? `Tap a square to place a ${DECOR_NAMES[tool.k].toLowerCase()} there.` : "Tap a thing to change it, or drag it to move it."}
          </p>
          <div className="map-maker-surface" style={{ aspectRatio: `${cols} / ${rows}` }}>
            <img src={preview} alt={`${name}, as it will look`} />
            <svg
              ref={surface}
              viewBox={`0 0 ${W} ${H}`}
              role="img"
              aria-label="Squares to paint"
              onPointerDown={down}
              onPointerMove={moveOver}
              onPointerUp={up}
              onPointerCancel={up}
            >
              <path
                d={[...Array.from({ length: cols + 1 }, (_, x) => `M${x * CELL} 0V${H}`), ...Array.from({ length: rows + 1 }, (_, y) => `M0 ${y * CELL}H${W}`)].join("")}
                className="maker-grid"
              />
              {box && <rect className="maker-box" x={Math.min(box.start.x, box.end.x) * CELL} y={Math.min(box.start.y, box.end.y) * CELL} width={(Math.abs(box.end.x - box.start.x) + 1) * CELL} height={(Math.abs(box.end.y - box.start.y) + 1) * CELL} />}
              {sel && <rect className="maker-selected" x={sel.x * CELL} y={sel.y * CELL} width={(sel.w ?? 1) * CELL} height={(sel.h ?? 1) * CELL} />}
            </svg>
          </div>
        </div>
      </div>
    </section>
  );
}

