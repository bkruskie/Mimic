/**
 * A battle map: tiles, a grid of squares or hexes, tokens and, for the DM, the fog drawn over cells players can't see.
 * Used by the DM page, the player's sheet and the table display. DOM and SVG, with tokens drawn on one canvas.
 *
 * Kept fast with 200 tokens on a phone (docs/benchmarks.md): everything over the tiles is laid out in image pixels
 * and scaled with one CSS transform, so zooming re-renders only the tiles and redraws the token canvas. Pins keep
 * their size on screen through the zoom, as the --k variable. Tokens are drawn on a canvas covering the screen and
 * a margin (tokenCanvas.ts), placed in screen pixels like the tiles; each token keeps an invisible button over it,
 * so pointers, keyboards, screen readers and tests find it as before, and names the token's conditions, which the canvas
 * marks with their number. A focused token's button shows the focus ring,
 * inside the disc. Each layer is built once per change to what it shows, and a dragged token's button re-renders
 * alone. Fog and darkness are single paths of merged runs of cells.
 */
import { TILE_SIZE, cellAt as gridCellAt, cellCentre, cellPolygon, cellsPath, columns, coveredCells, describeTemplate, distanceFeet, gridKind, gridPaths, isRadial, polygonPath, rows, snapOrigin, templatePath, tokenSpotAt, type DrawingShape, type MapScene, type Point, type PublicPing, type TemplatePlacement, type TemplateSpec, type Token, DRAW_POINTS_MAX } from "@mimicbox/table";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { figureSprite } from "./figures";
import { canvasDensity, contains, drawRegion, drawTokens, visibleRegion, type PlacedToken, type Region, type TokenLook } from "./tokenCanvas";

export type MapTool = "view" | "reveal" | "hide" | "move" | "measure" | "template" | "wall" | "erase" | "door" | "pin" | "light" | "draw" | "note" | "ping";
/** A drawing to show: a line or a note, whose it is, and whether only the DM sees it. */
export type ShownDrawing = DrawingShape & { id: string; label: string; dmOnly?: boolean };
/** An area template to draw: where it is, and whose it is. */
export type ShownTemplate = TemplatePlacement & { id: string; label: string; dmOnly?: boolean };
/** Tools that paint across squares by dragging. */
export type PaintTool = "reveal" | "hide" | "wall" | "erase";

interface Props {
  map: Pick<MapScene, "width" | "height" | "grid">;
  tiles: { tx: number; ty: number; url: string }[];
  tokens: Token[];
  /** The DM's own view: the squares players can see. Unrevealed squares get a fog overlay. */
  revealed?: ReadonlySet<number>;
  tool?: MapTool;
  canMove?: (t: Token) => boolean;
  onMove?: (t: Token, x: number, y: number) => void;
  onPaint?: (cells: { x: number; y: number }[], tool: PaintTool) => void;
  onDoor?: (x: number, y: number) => void;
  /** The DM's view: walls drawn on the map. */
  walls?: ReadonlySet<number>;
  /** Doors drawn on the map. With `onDoor` in the view tool, tapping one opens or closes it. */
  doors?: { x: number; y: number; open: boolean; locked?: boolean }[];
  /** Pins to draw. Those on the DM's layer get the dashed "only you" look. */
  pins?: { id: string; x: number; y: number; label: string; layer?: "dm" | "players" }[];
  /** With the pin tool, a tap on a cell. */
  onPin?: (x: number, y: number) => void;
  /** A dark map: the squares seen now. Every other square is drawn dimmed. */
  seen?: ReadonlySet<number> | readonly number[];
  /** The DM's view: lights on the map, drawn with their reach. */
  lights?: { id: string; x: number; y: number; radius: number }[];
  /** With the light tool, a tap on a cell. */
  onLight?: (x: number, y: number) => void;
  /** Zoom buttons under the map. Off for the table display, which always fits the map to the screen. */
  zoomControls?: boolean;
  /** The token whose turn it is. */
  activeTokenId?: string | null;
  /**
   * Condition names by token id (tokenConditions), built by each view from what it may already see. A token with any
   * gets a marker on the canvas, and its button names them.
   */
  conditions?: ReadonlyMap<string, readonly string[]>;
  /** Fit the whole map in the box instead of its width (the table display). */
  fit?: "width" | "contain";
  /** Area templates on the map, everyone's. */
  templates?: ShownTemplate[];
  /** With the template tool: the template to place, by dragging from its origin. */
  templateSpec?: TemplateSpec;
  /** With the template tool, a template dropped on the map. Without it, the tool places nothing. */
  onTemplate?: (t: TemplatePlacement) => void;
  /** Lines and notes on the map (drawings.ts). */
  drawings?: ShownDrawing[];
  /** With the draw tool: the colour and width of the next line. */
  drawStyle?: { colour: string; width: number };
  /** With the draw tool, a finished line. */
  onDraw?: (d: DrawingShape) => void;
  /** With the note tool, a tap where a note goes. */
  onNote?: (p: Point) => void;
  /** The DM's view: creatures' hit points by token id, drawn as a bar and named on each token's button. */
  health?: ReadonlyMap<string, { hp: number; max: number }>;
  /** Pings on the map: each plays once on this device, as it arrives. */
  pings?: PublicPing[];
  /** With the ping tool, a tap. */
  onPing?: (p: Point) => void;
  label: string;
}

export function MapView({ map, tiles, tokens, revealed, tool = "view", canMove = () => false, onMove, onPaint, onDoor, walls, doors, pins, onPin, seen, lights, onLight, zoomControls = true, activeTokenId = null, conditions, fit = "width", templates, templateSpec, onTemplate, drawings, drawStyle, onDraw, onNote, pings, onPing, health, label }: Props) {
  const [ruler, setRuler] = useState<{ from: { x: number; y: number }; to: { x: number; y: number } } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState<{ token: Token; x: number; y: number } | null>(null);
  const [paint, setPaint] = useState<Map<number, { x: number; y: number }> | null>(null);
  // Starting a drag from a token: stable, so tokens that aren't moving never re-render.
  const grab = useCallback((t: Token, pointerId: number) => {
    surface.current?.setPointerCapture(pointerId);
    setDrag({ token: t, x: t.x, y: t.y });
  }, []);
  const cols = columns(map);
  const rws = rows(map);
  const { size, offsetX, offsetY } = map.grid;
  const kind = gridKind(map);
  const hex = kind === "hex-rows" || kind === "hex-columns";
  // Every hex outline, in blocks so the browser draws only the blocks on screen; recomputed only when the grid changes.
  const hexGrid = useMemo(() => (hex ? gridPaths(map) : []), [hex, map.width, map.height, map.grid.size, map.grid.offsetX, map.grid.offsetY, map.grid.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scale to the box, then let the user zoom from there.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth || map.width;
      const h = el.clientHeight || map.height;
      setFitScale(fit === "contain" ? Math.min(w / map.width, h / map.height) : Math.min(1, w / map.width));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [map.width, map.height, fit]);

  const scale = fitScale * zoom;
  const W = map.width;
  const H = map.height;

  // The part of the map the token canvas covers: what's on screen and a margin, redrawn when a scroll leaves it.
  const [region, setRegion] = useState<(Region & { scale: number }) | null>(null);
  const view = useRef({ scale, W, H, region: region });
  view.current.scale = scale;
  view.current.W = W;
  view.current.H = H;
  const checkRegion = useCallback((force: boolean) => {
    const el = box.current;
    if (!el) return;
    const { scale: s, W: w, H: h, region: current } = view.current;
    const visible = visibleRegion(el, s, w, h);
    if (!force && current && current.scale === s && contains(current, visible)) return;
    const next = { ...drawRegion(visible, w, h), scale: s };
    view.current.region = next;
    setRegion(next);
  }, []);
  useLayoutEffect(() => checkRegion(true), [scale, W, H, checkRegion]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onChange = () => checkRegion(false);
    el.addEventListener("scroll", onChange, { passive: true });
    const ro = new ResizeObserver(onChange);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", onChange);
      ro.disconnect();
    };
  }, [checkRegion]);
  const [focusedTokenId, setFocusedTokenId] = useState<string | null>(null);
  const look = useTheme();
  const cellAt = (e: PointerEvent): { x: number; y: number } => {
    const r = surface.current!.getBoundingClientRect();
    return gridCellAt(map, (e.clientX - r.left) / scale, (e.clientY - r.top) / scale);
  };
  /** Where a dragged token or the ruler's end lands: a cell, or any point on a map with no grid. */
  const spotAt = (e: PointerEvent): { x: number; y: number } => {
    const r = surface.current!.getBoundingClientRect();
    return tokenSpotAt(map, (e.clientX - r.left) / scale, (e.clientY - r.top) / scale);
  };
  const center = (x: number, y: number) => {
    const c = cellCentre(map, x, y);
    return { cx: c.x, cy: c.y };
  };
  /** A cell's shape: a rect on squares (crisp, and what the tests look for), a polygon on hexes. */
  const shape = (x: number, y: number, className: string, key: string, shrink = 1) => {
    if (!hex) {
      const inset = (size * (1 - shrink)) / 2;
      return <rect key={key} className={className} x={offsetX + x * size + inset} y={offsetY + y * size + inset} width={size * shrink} height={size * shrink} />;
    }
    const c = cellCentre(map, x, y);
    const pts = cellPolygon(map, x, y).map((p): Point => ({ x: c.x + (p.x - c.x) * shrink, y: c.y + (p.y - c.y) * shrink }));
    return <path key={key} className={className} d={polygonPath(pts)} />;
  };
  const painting = tool === "reveal" || tool === "hide" || tool === "wall" || tool === "erase";
  const [measuring, setMeasuring] = useState(false);
  // The ruler belongs to the Measure tool: it goes when another tool is picked, so it can't be taken for a template.
  useEffect(() => {
    if (tool !== "measure") setRuler(null);
  }, [tool]);
  // A template being placed: pressed at its origin and dragged the way it points (round ones follow the pointer).
  const [draft, setDraft] = useState<TemplatePlacement | null>(null);
  // A line being drawn, in image pixels.
  const [line, setLine] = useState<Point[] | null>(null);
  useEffect(() => {
    if (tool !== "draw") setLine(null);
  }, [tool]);
  const pointAt = (e: PointerEvent): Point => {
    const r = surface.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(W, (e.clientX - r.left) / scale)), y: Math.max(0, Math.min(H, (e.clientY - r.top) / scale)) };
  };

  function down(e: PointerEvent) {
    if (tool === "draw" && onDraw && drawStyle) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setLine([pointAt(e)]);
      return;
    }
    if (tool === "note" && onNote) {
      onNote(pointAt(e));
      return;
    }
    if (tool === "ping" && onPing) {
      onPing(pointAt(e));
      return;
    }
    if (tool === "template") {
      if (!templateSpec || !onTemplate) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const origin = snapOrigin(map, templateSpec.shape, pointAt(e));
      setDraft({ ...templateSpec, origin, toward: origin });
      return;
    }
    if (tool === "measure") {
      e.currentTarget.setPointerCapture(e.pointerId);
      const c = spotAt(e);
      setRuler({ from: c, to: c });
      setMeasuring(true);
      return;
    }
    if (tool === "pin" && onPin) {
      const c = cellAt(e);
      onPin(c.x, c.y);
      return;
    }
    if (tool === "light" && onLight) {
      const c = cellAt(e);
      onLight(c.x, c.y);
      return;
    }
    if (tool === "door" && onDoor) {
      const c = cellAt(e);
      onDoor(c.x, c.y);
      return;
    }
    if (tool === "view" && onDoor) {
      const c = cellAt(e);
      if (doors?.some((d) => d.x === c.x && d.y === c.y)) onDoor(c.x, c.y);
      return;
    }
    if (!painting || !onPaint) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const c = cellAt(e);
    setPaint(new Map([[c.y * cols + c.x, c]]));
  }
  function moveOver(e: PointerEvent) {
    if (line) {
      const p = pointAt(e);
      const last = line[line.length - 1]!;
      // A point every few screen pixels: smooth enough, and a long line stays within what the host accepts.
      if (Math.hypot(p.x - last.x, p.y - last.y) * scale >= 4) setLine([...line, p]);
      return;
    }
    if (draft) {
      const p = pointAt(e);
      if (isRadial(draft.shape)) {
        const origin = snapOrigin(map, draft.shape, p);
        if (origin.x !== draft.origin.x || origin.y !== draft.origin.y) setDraft({ ...draft, origin, toward: origin });
      } else setDraft({ ...draft, toward: { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 } });
    } else if (measuring && ruler) {
      const c = spotAt(e);
      if (c.x !== ruler.to.x || c.y !== ruler.to.y) setRuler({ ...ruler, to: c });
    } else if (paint) {
      const c = cellAt(e);
      if (!paint.has(c.y * cols + c.x)) setPaint(new Map(paint).set(c.y * cols + c.x, c));
    } else if (drag) setDrag({ ...drag, ...spotAt(e) });
  }
  function up() {
    if (line && onDraw && drawStyle && line.length >= 2) onDraw({ kind: "line", points: thin(line, DRAW_POINTS_MAX), colour: drawStyle.colour, width: drawStyle.width });
    setLine(null);
    // A cone, cube or line needs a drag to point it; a tap places nothing.
    if (draft && onTemplate && (isRadial(draft.shape) || Math.hypot(draft.toward.x - draft.origin.x, draft.toward.y - draft.origin.y) >= size / 4)) onTemplate(draft);
    setDraft(null);
    setMeasuring(false);
    if (paint && onPaint && painting) onPaint([...paint.values()], tool as PaintTool);
    setPaint(null);
    if (drag && onMove && (drag.x !== drag.token.x || drag.y !== drag.token.y)) onMove(drag.token, drag.x, drag.y);
    setDrag(null);
  }

  // Each layer is rebuilt only when what it shows changes: not on zoom, a drag, the ruler or painting.
  const tileLayer = useMemo(
    () =>
      tiles.map((t) => (
        <img
          key={`${t.tx}:${t.ty}`}
          src={t.url}
          alt=""
          draggable={false}
          style={{ left: t.tx * TILE_SIZE * scale, top: t.ty * TILE_SIZE * scale, width: Math.min(TILE_SIZE, W - t.tx * TILE_SIZE) * scale, height: Math.min(TILE_SIZE, H - t.ty * TILE_SIZE) * scale }}
        />
      )),
    [tiles, W, H, scale],
  );
  const gridLayer = useMemo(
    () =>
      kind === "none" ? null : hex ? (
        // Opaque lines faded as one group: neighbouring blocks share their edge lines, which mustn't look brighter.
        <g opacity={0.35}>
          {hexGrid.map((d, i) => (
            <path key={i} d={d} fill="none" stroke="rgb(239,228,210)" strokeWidth={Math.max(1, size / 60)} />
          ))}
        </g>
      ) : (
        <>
          <defs>
            <pattern id="grid" x={offsetX} y={offsetY} width={size} height={size} patternUnits="userSpaceOnUse">
              <path d={`M ${size} 0 L 0 0 0 ${size}`} fill="none" stroke="rgba(239,228,210,0.35)" strokeWidth={Math.max(1, size / 60)} />
            </pattern>
          </defs>
          <rect width={W} height={H} fill="url(#grid)" />
        </>
      ),
    [kind, hex, hexGrid, size, offsetX, offsetY, W, H],
  );
  // Fog over the squares players can't see. Hexes: the whole map minus the revealed hexes, so margins outside every
  // hex are fogged too, as they are in what players receive. Squares: each unrevealed square, merged along rows.
  const fogLayer = useMemo(() => {
    if (!revealed) return null;
    if (hex) return <path className="fog" fillRule="evenodd" d={`M0 0H${W}V${H}H0Z${cellsPath(map, revealed)}`} />;
    let d = "";
    for (let y = 0; y < rws; y++) {
      for (let x = 0; x < cols; x++) {
        if (revealed.has(y * cols + x)) continue;
        const start = x;
        while (x + 1 < cols && !revealed.has(y * cols + x + 1)) x++;
        d += `M${offsetX + start * size} ${offsetY + y * size}H${offsetX + (x + 1) * size}V${offsetY + (y + 1) * size}H${offsetX + start * size}Z`;
      }
    }
    return d ? <path className="fog" d={d} /> : null;
  }, [revealed, hex, cols, rws, size, offsetX, offsetY, W, H, map.grid.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  // Darkness: everything not seen now, as one path (the map minus the seen cells), on squares and hexes alike.
  const darkness = useMemo(() => (seen ? `M0 0H${W}V${H}H0Z${cellsPath(map, seen)}` : ""), [seen, W, H, size, offsetX, offsetY, map.grid.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const lightLayer = useMemo(
    () =>
      lights?.map((l) => {
        const { cx, cy } = center(l.x, l.y);
        return (
          <g key={l.id} className="light">
            <circle className="light-reach" cx={cx} cy={cy} r={(l.radius + 0.5) * size} strokeWidth={Math.max(1, size / 30)} />
            <circle className="light-flame" cx={cx} cy={cy} r={size * 0.18} />
          </g>
        );
      }),
    [lights, W, H, size, offsetX, offsetY, map.grid.kind], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const wallLayer = useMemo(() => walls && [...walls].map((i) => shape(i % cols, Math.floor(i / cols), "wall", `w${i}`)), [walls, cols, hex, size, offsetX, offsetY, W, H]); // eslint-disable-line react-hooks/exhaustive-deps
  const doorLayer = useMemo(() => doors?.map((d) => shape(d.x, d.y, d.open ? "door open" : d.locked ? "door locked" : "door", `d${d.x}:${d.y}`, 0.7)), [doors, hex, size, offsetX, offsetY, W, H]); // eslint-disable-line react-hooks/exhaustive-deps
  const pinLayer = useMemo(
    () =>
      pins?.map((p) => {
        const { cx, cy } = center(p.x, p.y);
        return (
          <span
            key={p.id}
            className={`pin ${p.layer === "dm" ? "dm" : ""}`}
            aria-label={`Pin: ${p.label}${p.layer === "dm" ? " (only you)" : ""}`}
            // Placed in image pixels, then scaled back to screen pixels: 2 pixels below the top of its cell.
            style={{ left: cx, top: cy - size * 0.5, transform: "scale(calc(1 / var(--k))) translate(-50%, 2px)", transformOrigin: "0 0", fontSize: `clamp(11px, calc(${size * 0.2}px * var(--k)), 15px)` }}
          >
            {p.label}
          </span>
        );
      }),
    [pins, W, H, size, offsetX, offsetY, map.grid.kind], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Area templates: the cells each covers (none with no grid) and its outline, with its label at its origin.
  const templateMark = (t: TemplatePlacement, key: string, className: string) => {
    const cells = kind === "none" ? "" : cellsPath(map, coveredCells(map, t));
    return (
      <g key={key} className={`template ${className}`}>
        {cells && <path className="template-cells" d={cells} />}
        <path className="template-shape" fillRule="evenodd" d={templatePath(map, t)} strokeWidth={Math.max(2, size / 25)} />
      </g>
    );
  };
  const templateLayer = useMemo(
    () => templates?.map((t) => templateMark(t, t.id, t.dmOnly ? "dm" : "")),
    [templates, W, H, size, offsetX, offsetY, map.grid.kind], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const templateLabels = useMemo(
    () =>
      templates?.map((t) => {
        const text = `${t.label}: ${describeTemplate(t)}`;
        return (
          <span
            key={t.id}
            className={`pin template-label ${t.dmOnly ? "dm" : ""}`}
            aria-label={`Template: ${text}${t.dmOnly ? " (only you)" : ""}`}
            style={{ left: t.origin.x, top: t.origin.y, transform: "scale(calc(1 / var(--k))) translate(-50%, calc(-100% - 6px))", transformOrigin: "0 0", fontSize: `clamp(11px, calc(${size * 0.2}px * var(--k)), 15px)` }}
          >
            {text}
          </span>
        );
      }),
    [templates, size],
  );
  // Lines keep their width on screen whatever the zoom; notes keep their size like pins.
  const drawLayer = useMemo(
    () =>
      drawings
        ?.filter((d) => d.kind === "line")
        .map((d) => <polyline key={d.id} className={`drawing ${d.dmOnly ? "dm" : ""}`} points={d.points.map((p) => `${p.x},${p.y}`).join(" ")} stroke={d.colour} strokeWidth={d.width} vectorEffect="non-scaling-stroke" />),
    [drawings],
  );
  const noteLayer = useMemo(
    () =>
      drawings
        ?.filter((d) => d.kind === "text")
        .map((d) => (
          <span
            key={d.id}
            className={`map-note ${d.dmOnly ? "dm" : ""}`}
            aria-label={`Note by ${d.label}: ${d.text}${d.dmOnly ? " (only you)" : ""}`}
            style={{ left: d.points[0]!.x, top: d.points[0]!.y, color: d.colour, transform: "scale(calc(1 / var(--k))) translate(-50%, -50%)", transformOrigin: "0 0", fontSize: `${12 + d.width * 2}px` }}
          >
            {d.text}
          </span>
        )),
    [drawings],
  );
  // Pings play once on this device: those already here when the map opened are old news.
  const seenPings = useRef<Set<string> | null>(null);
  const [playing, setPlaying] = useState<PublicPing[]>([]);
  useEffect(() => {
    if (!pings) return;
    if (!seenPings.current) {
      seenPings.current = new Set(pings.map((p) => p.id));
      return;
    }
    const fresh = pings.filter((p) => !seenPings.current!.has(p.id));
    if (!fresh.length) return;
    for (const p of fresh) seenPings.current.add(p.id);
    setPlaying((now) => [...now, ...fresh]);
    const timer = setTimeout(() => setPlaying((now) => now.filter((p) => !fresh.includes(p))), 2600);
    return () => clearTimeout(timer);
  }, [pings]);
  const placed = useMemo(
    (): PlacedToken[] =>
      tokens.map((t) => {
        const at = drag?.token.id === t.id ? drag : t;
        const c = cellCentre(map, at.x, at.y);
        return { token: t, cx: c.x, cy: c.y };
      }),
    [tokens, drag, size, offsetX, offsetY, W, H, map.grid.kind], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const tokenLayer = placed.map(({ token: t, cx, cy }) => {
    const movable = tool === "move" || tool === "view" ? canMove(t) : false;
    // Only the focused token's button depends on the zoom: its focus ring keeps its size on screen.
    const ring = t.id === focusedTokenId ? 1 / scale : null;
    const marks = conditions?.get(t.id);
    const hp = health?.get(t.id);
    return <TokenButton key={t.id} token={t} left={cx - size * 0.42} top={cy - size * 0.42} size={size} movable={movable} acting={t.id === activeTokenId} conditions={[...(marks ?? []).map((m) => m.toLowerCase()), ...(hp ? [`${hp.hp} of ${hp.max} hit points`] : [])].join(", ")} ring={ring} onGrab={grab} onFocusChange={setFocusedTokenId} />;
  });
  // Draws the tokens. Skipped while the region is from an earlier zoom: a new one is on its way in this frame.
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = canvas.current;
    if (!c || !region || region.scale !== scale) return;
    const density = canvasDensity(region, scale, window.devicePixelRatio);
    const w = Math.max(1, Math.round(region.w * density));
    const h = Math.max(1, Math.round(region.h * density));
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    drawTokens(ctx, placed, region, density, { ...look, size, scale, activeTokenId, conditions, health, sprite: figureSprite });
  }, [placed, region, scale, size, activeTokenId, conditions, health, look]);

  return (
    <div className="map-view">
      <div className="map-box" ref={box} role="group" aria-roledescription="map" aria-label={label}>
        <div
          ref={surface}
          className={`map-surface ${painting || tool === "measure" || tool === "template" || tool === "door" || tool === "pin" || tool === "light" || tool === "draw" || tool === "note" || tool === "ping" ? "painting" : ""}`}
          style={{ width: W * scale, height: H * scale }}
          onPointerDown={down}
          onPointerMove={moveOver}
          onPointerUp={up}
          onPointerCancel={up}
        >
          {/* Tiles are placed in screen pixels, so neighbouring tiles meet without a seam. */}
          {tileLayer}
          <div className="map-layer" style={{ width: W, height: H, transform: `scale(${scale})` }}>
            <svg className="map-overlay" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
              {gridLayer}
              {fogLayer}
              {darkness && <path className="darkness" fillRule="evenodd" d={darkness} />}
              {lightLayer}
              {wallLayer}
              {doorLayer}
              {templateLayer}
              {drawLayer}
              {line && drawStyle && <polyline className="drawing" points={line.map((p) => `${p.x},${p.y}`).join(" ")} stroke={drawStyle.colour} strokeWidth={drawStyle.width} vectorEffect="non-scaling-stroke" />}
              {draft && templateMark(draft, "draft", "draft")}
              {paint && [...paint.values()].map((c) => shape(c.x, c.y, `paint-${tool}`, `p${c.x}:${c.y}`))}
              {ruler && (
                <g className="ruler">
                  <line x1={center(ruler.from.x, ruler.from.y).cx} y1={center(ruler.from.x, ruler.from.y).cy} x2={center(ruler.to.x, ruler.to.y).cx} y2={center(ruler.to.x, ruler.to.y).cy} strokeWidth={Math.max(2, size / 14)} />
                  <circle cx={center(ruler.to.x, ruler.to.y).cx} cy={center(ruler.to.x, ruler.to.y).cy} r={size / 8} />
                </g>
              )}
            </svg>
            {/* Pins keep their size on screen: --k is the zoom. Token buttons don't use it, so zooming restyles none. */}
            <div className="map-marks" style={{ "--k": scale } as CSSProperties}>
              {pinLayer}
              {templateLabels}
              {noteLayer}
              {playing.map((p) => (
                <span key={p.id} className="map-ping" style={{ left: p.x, top: p.y }} aria-hidden="true">
                  <span className="map-ping-name">{p.label}</span>
                </span>
              ))}
            </div>
          </div>
          {/* Token drawings, in screen pixels like the tiles: a canvas inside the zoomed layer is rescaled every frame
              while the map scrolls. */}
          {region && <canvas ref={canvas} className="map-tokens" aria-hidden="true" style={{ left: region.x * scale, top: region.y * scale, width: region.w * scale, height: region.h * scale }} />}
          {/* Token buttons over their drawings: they draw nothing but the focus ring. */}
          <div className="map-layer" style={{ width: W, height: H, transform: `scale(${scale})` }}>
            <div className="map-marks">{tokenLayer}</div>
          </div>
        </div>
      </div>
      {/* Who pinged, for screen readers: the ripple itself is only a picture. */}
      <span className="visually-hidden" role="status">
        {playing.length ? `${playing[playing.length - 1]!.label} pinged the map` : ""}
      </span>
      {zoomControls && (
      <div className="row map-zoom">
        {ruler && !draft && (
          <span className="ruler-label" role="status">
            {distanceFeet(ruler.from, ruler.to, map)} ft
          </span>
        )}
        {draft && (
          <span className="ruler-label" role="status">
            {describeTemplate(draft)}
          </span>
        )}
        <button type="button" className="btn btn-quiet" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}>
          −
        </button>
        <span className="muted small">{Math.round(scale * 100)}%</span>
        <button type="button" className="btn btn-quiet" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(4, z * 1.25))}>
          +
        </button>
      </div>
      )}
    </div>
  );
}

/** One token's button, laid out in image pixels over its drawing on the canvas. Re-renders only when it changes. */
/** `conditions` is the token's conditions as its name reads them ("prone, restrained"), or empty. */
const TokenButton = memo(function TokenButton({ token: t, left, top, size, movable, acting, conditions, ring, onGrab, onFocusChange }: { token: Token; left: number; top: number; size: number; movable: boolean; acting: boolean; conditions: string; ring: number | null; onGrab: (t: Token, pointerId: number) => void; onFocusChange: (id: string | null) => void }) {
  return (
    <button
      type="button"
      className={`token ${t.hidden ? "hidden" : ""} ${movable ? "movable" : ""} ${acting ? "acting" : ""}`}
      aria-label={`${t.name}${t.hidden ? " (hidden)" : ""}${conditions ? `, ${conditions}` : ""}${acting ? ", acting now" : ""}`}
      title={t.name}
      // With keyboard focus, `ring` is one screen pixel in image pixels: the outline is 3 of them, inside the disc.
      style={{ left, top, width: size * 0.84, height: size * 0.84, ...(ring ? { outlineWidth: 3 * ring, outlineOffset: -3 * ring } : {}) }}
      onFocus={(e) => onFocusChange(e.currentTarget.matches(":focus-visible") ? t.id : null)}
      onBlur={() => onFocusChange(null)}
      onPointerDown={(e) => {
        if (!movable) return;
        e.stopPropagation();
        onGrab(t, e.pointerId);
      }}
    />
  );
});

/** The theme's turn colour and display font for the canvas, read again when the theme changes or fonts load. */
function useTheme(): Pick<TokenLook, "font" | "brass"> {
  const read = () => {
    const css = getComputedStyle(document.documentElement);
    const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    return { font: v("--font-display", "serif"), brass: v("--brass", "#c9973f") };
  };
  const [look, setLook] = useState(read);
  useEffect(() => {
    // Always a new object, so the canvas is drawn again, also when fonts load and the initials' font changes.
    const update = () => setLook(read());
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    document.fonts?.ready.then(update);
    document.fonts?.addEventListener?.("loadingdone", update);
    return () => {
      mo.disconnect();
      document.fonts?.removeEventListener?.("loadingdone", update);
    };
  }, []);
  return look;
}

/** At most `max` points, keeping the first and last: a long line is thinned evenly. */
function thin(points: Point[], max: number): Point[] {
  const round = (p: Point) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
  if (points.length <= max) return points.map(round);
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => round(points[Math.round(i * step)]!));
}
