/**
 * A battle map: tiles, a grid of squares or hexes, tokens and, for the DM, the fog drawn over cells players can't see.
 * Used by the DM page, the player's sheet and the table display. Plain DOM and SVG, no canvas, so it stays crisp
 * when zoomed and simple to test.
 *
 * Kept fast with 200 tokens on a phone (docs/benchmarks.md): everything over the tiles is laid out in image pixels
 * and scaled with one CSS transform, so zooming re-renders only the tiles. Token borders and pins keep their size on
 * screen through the zoom, as the --k variable. Each layer is built once per change to what it
 * shows, and a dragged token re-renders alone. Fog and darkness are single paths of merged runs of cells.
 */
import { TILE_SIZE, cellAt as gridCellAt, cellCentre, cellPolygon, cellsPath, columns, distanceFeet, gridKind, gridPaths, polygonPath, rows, tokenSpotAt, type MapScene, type Point, type Token } from "@mimicbox/table";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";

export type MapTool = "view" | "reveal" | "hide" | "move" | "measure" | "wall" | "erase" | "door" | "pin" | "light";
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
  doors?: { x: number; y: number; open: boolean }[];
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
  /** Fit the whole map in the box instead of its width (the table display). */
  fit?: "width" | "contain";
  label: string;
}

export function MapView({ map, tiles, tokens, revealed, tool = "view", canMove = () => false, onMove, onPaint, onDoor, walls, doors, pins, onPin, seen, lights, onLight, zoomControls = true, activeTokenId = null, fit = "width", label }: Props) {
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

  function down(e: PointerEvent) {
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
    if (measuring && ruler) {
      const c = spotAt(e);
      if (c.x !== ruler.to.x || c.y !== ruler.to.y) setRuler({ ...ruler, to: c });
    } else if (paint) {
      const c = cellAt(e);
      if (!paint.has(c.y * cols + c.x)) setPaint(new Map(paint).set(c.y * cols + c.x, c));
    } else if (drag) setDrag({ ...drag, ...spotAt(e) });
  }
  function up() {
    setMeasuring(false);
    if (paint && onPaint && painting) onPaint([...paint.values()], tool as PaintTool);
    setPaint(null);
    if (drag && onMove && (drag.x !== drag.token.x || drag.y !== drag.token.y)) onMove(drag.token, drag.x, drag.y);
    setDrag(null);
  }

  const W = map.width;
  const H = map.height;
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
  const doorLayer = useMemo(() => doors?.map((d) => shape(d.x, d.y, d.open ? "door open" : "door", `d${d.x}:${d.y}`, 0.7)), [doors, hex, size, offsetX, offsetY, W, H]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const tokenLayer = tokens.map((t) => {
    const at = drag?.token.id === t.id ? drag : t;
    const { cx, cy } = center(at.x, at.y);
    const movable = tool === "move" || tool === "view" ? canMove(t) : false;
    return <TokenButton key={t.id} token={t} left={cx - size * 0.42} top={cy - size * 0.42} size={size} movable={movable} acting={t.id === activeTokenId} onGrab={grab} />;
  });

  return (
    <div className="map-view">
      <div className="map-box" ref={box} role="group" aria-roledescription="map" aria-label={label}>
        <div
          ref={surface}
          className={`map-surface ${painting || tool === "measure" || tool === "door" || tool === "pin" || tool === "light" ? "painting" : ""}`}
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
              {paint && [...paint.values()].map((c) => shape(c.x, c.y, `paint-${tool}`, `p${c.x}:${c.y}`))}
              {ruler && (
                <g className="ruler">
                  <line x1={center(ruler.from.x, ruler.from.y).cx} y1={center(ruler.from.x, ruler.from.y).cy} x2={center(ruler.to.x, ruler.to.y).cx} y2={center(ruler.to.x, ruler.to.y).cy} strokeWidth={Math.max(2, size / 14)} />
                  <circle cx={center(ruler.to.x, ruler.to.y).cx} cy={center(ruler.to.x, ruler.to.y).cy} r={size / 8} />
                </g>
              )}
            </svg>
            {/* Pins and token borders keep their size on screen: --k is the zoom. */}
            <div className="map-marks" style={{ "--k": scale } as CSSProperties}>
              {pinLayer}
              {tokenLayer}
            </div>
          </div>
        </div>
      </div>
      {zoomControls && (
      <div className="row map-zoom">
        {ruler && (
          <span className="ruler-label" role="status">
            {distanceFeet(ruler.from, ruler.to, map)} ft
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

/** One token, laid out in image pixels. Re-renders only when it changes. */
const TokenButton = memo(function TokenButton({ token: t, left, top, size, movable, acting, onGrab }: { token: Token; left: number; top: number; size: number; movable: boolean; acting: boolean; onGrab: (t: Token, pointerId: number) => void }) {
  return (
    <button
      type="button"
      className={`token ${t.hidden ? "hidden" : ""} ${movable ? "movable" : ""} ${acting ? "acting" : ""}`}
      aria-label={`${t.name}${t.hidden ? " (hidden)" : ""}${acting ? ", acting now" : ""}`}
      title={t.name}
      // In image pixels; the border, shadow and smallest text size keep their size on screen (styles.css).
      style={{ left, top, width: size * 0.84, height: size * 0.84, background: t.color, fontSize: `max(calc(10px / var(--k)), ${size * 0.32}px)` }}
      onPointerDown={(e) => {
        if (!movable) return;
        e.stopPropagation();
        onGrab(t, e.pointerId);
      }}
    >
      {initials(t.name)}
    </button>
  );
});

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
