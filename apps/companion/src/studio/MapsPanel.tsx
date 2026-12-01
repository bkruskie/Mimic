/**
 * The DM's maps: add an image, line up the grid, reveal and hide squares, place tokens, and choose which map the
 * players see. The DM always sees the whole image; squares players can't see are shaded.
 */
import { derive, newId, srdContent, type Character } from "@mimicbox/ruleset-dnd5e";
import {
  actingTokenId,
  campaignTokenConditions,
  addMap,
  columns,
  cycleDoor,
  explore,
  removeMap,
  removeToken,
  revealAll,
  rows,
  saveToken,
  setActiveMap,
  setExplore,
  setGrid,
  setRevealed,
  setWalls,
  setDark,
  setTokenController,
  setTokenSight,
  toggleLight,
  partyVision,
  FEET_PER_SQUARE,
  PIN_TEXT_MAX,
  gridKind,
  placePin,
  placedByDm,
  removePin,
  clearTemplates,
  setDoorLock,
  isUvttName,
  readUvtt,
  type UvttMap,
  tokenHealth,
  clearDrawings,
  liveDrawings,
  livePings,
  ping,
  placeDrawing,
  removeDrawing,
  liveTemplates,
  placeTemplate,
  removeTemplate,
  tokensInTemplate,
  type GridKind,
  type TemplateSpec,
  type PinLayer,
  type MapScene,
  type Token,
} from "@mimicbox/table";
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ComponentType, type SVGProps } from "react";
import { createPortal } from "react-dom";
import { DoorIcon, EraserIcon, EyeIcon, EyeOffIcon, HandIcon, LampIcon, NoteIcon, PenIcon, PingIcon, PinIcon, RulerIcon, ShapesIcon, WallIcon } from "../lib/icons";
import { DEFAULT_DRAW_STYLE, DrawTools, type DrawStyle } from "../components/DrawTools";
import { Drawer } from "../components/Drawer";
import { useWideTable } from "../components/SidePanel";
import { MapView, type MapTool, type ShownDrawing, type ShownTemplate } from "../components/MapView";
import { TemplateTools } from "../components/TemplateTools";
import { cutMap } from "../lib/mapImages";
import { deleteTiles, loadTiles, saveTiles, type StudioCampaign } from "./store";

const PARTY_COLORS = ["#7FA66B", "#C9973F", "#6FA3C7", "#B08AD6", "#E0A15A", "#8FC9B5"];
const CREATURE_COLOR = "#D9476B";

/** Lights by what they are, as reach in squares (bright and dim light together). */
const LIGHTS: [number, string][] = [
  [2, "Candle, 10 ft"],
  [8, "Torch or the Light cantrip, 40 ft"],
  [12, "Lantern, 60 ft"],
  [6, "Brazier, 30 ft"],
];
const DARKVISION: [number, string][] = [
  [0, "No darkvision"],
  [12, "Darkvision 60 ft"],
  [24, "Darkvision 120 ft"],
];

/** A character's darkvision in squares, from their sheet, for their token on a dark map. */
const darkvisionOf = (c: Character | null): number => {
  if (!c) return 0;
  try {
    return Math.round((derive(c, srdContent).darkvision ?? 0) / FEET_PER_SQUARE);
  } catch {
    return 0;
  }
};
const partyToken = (m: { userId: string; character: Character | null }, x: number, y: number, color: string): Omit<Token, "id"> => {
  const darkvision = darkvisionOf(m.character);
  return { name: m.character!.name, x, y, memberId: m.userId, hidden: false, color, ...(darkvision ? { darkvision } : {}) };
};

export function MapsPanel({ campaign, update, onTilesChanged }: { campaign: StudioCampaign; update: (fn: (c: StudioCampaign) => StudioCampaign) => void; onTilesChanged: (mapId: string) => void }) {
  const maps = campaign.maps ?? [];
  const [selected, setSelected] = useState<string | null>(maps[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const map = maps.find((m) => m.id === selected) ?? null;
  // The map maker, open on a new map (null) or a made one.
  const [making, setMaking] = useState<{ map: MapScene | null } | null>(null);

  async function addFromFile(picked: File) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      // A Universal VTT map: its picture, and walls, doors and lights from its lines.
      let vtt: UvttMap | null = null;
      let file = picked;
      if (isUvttName(picked.name)) {
        let json: unknown;
        try {
          json = JSON.parse(await picked.text());
        } catch {
          throw new Error("That Universal VTT file isn't valid JSON, so it can't be read.");
        }
        vtt = readUvtt(json);
        file = new File([await (await fetch(vtt.image)).blob()], picked.name.replace(/\.[^.]+$/, ".png"));
      }
      const { width, height, tiles } = await cutMap(file);
      const id = newId();
      await saveTiles(id, tiles);
      const size = vtt ? width / vtt.cols : Math.max(32, Math.round(Math.max(width, height) / 30));
      const party = Object.values(campaign.members).filter((m) => m.character);
      const scene: MapScene = {
        id,
        name: picked.name.replace(/\.[^.]+$/, "").slice(0, 60) || "Map",
        width,
        height,
        grid: { size, offsetX: 0, offsetY: 0 },
        revealed: [],
        tokens: party.map((m, i) => ({ id: newId(), ...partyToken(m, i, 0, PARTY_COLORS[i % PARTY_COLORS.length]!) })),
        ...(vtt ? { walls: vtt.walls, doors: vtt.doors, lights: vtt.lights.map((l) => ({ ...l, id: newId() })) } : {}),
      };
      if (vtt)
        setNote(
          `${scene.name} came with ${vtt.walls.length} wall squares, ${vtt.doors.length} door${vtt.doors.length === 1 ? "" : "s"} and ${vtt.lights.length} light${vtt.lights.length === 1 ? "" : "s"}. Walls here are squares, so a wall along a grid line takes the squares on one side of it: check them with Draw walls and Erase walls.`,
        );
      update((c) => ({ ...c, ...addMap(c, scene) }));
      onTilesChanged(id);
      setSelected(id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (making)
    return (
      <Suspense fallback={<p className="muted">Opening the map maker…</p>}>
        <MapMaker
          map={making.map}
          update={update}
          onTilesChanged={onTilesChanged}
          onDone={(id) => {
            setMaking(null);
            if (id) setSelected(id);
          }}
        />
      </Suspense>
    );

  return (
    <section className="section panel" aria-label="Maps">
      <div className="spread">
        <h2>Maps</h2>
        <div className="row">
          <button className="btn" onClick={() => setMaking({ map: null })}>
            Make a map
          </button>
          <button className="btn" disabled={busy} onClick={() => fileInput.current?.click()}>
            {busy ? "Preparing the map…" : "Add a map"}
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="image/*,.dd2vtt,.df2vtt,.uvtt"
          hidden
          aria-label="Map image"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void addFromFile(f);
            e.target.value = "";
          }}
        />
      </div>
      {error && <p className="notice">{error}</p>}
      {note && <p className="notice notice-todo">{note}</p>}
      {maps.length === 0 && <p className="muted small">Make a map here, or add a battle map picture (JPEG, PNG or WebP) or a Universal VTT file from Dungeondraft or DungeonFog, which brings its walls and doors. It stays on this device; players get only the squares you reveal.</p>}
      {maps.length > 0 && (
        <div className="row" role="group" aria-label="Your maps" style={{ marginTop: 8 }}>
          {maps.map((m) => (
            <button key={m.id} className="chip" aria-pressed={m.id === selected} onClick={() => setSelected(m.id)}>
              {m.name}
              {campaign.activeMapId === m.id ? " (players see this)" : ""}
            </button>
          ))}
        </div>
      )}
      {map && <MapEditor key={map.id} campaign={campaign} map={map} update={update} onDeleted={() => setSelected(null)} onMake={map.made ? () => setMaking({ map }) : undefined} />}
    </section>
  );
}

const MapMaker = lazy(() => import("./MapMaker"));

export const TOOL_ICONS: Record<MapTool, ComponentType<SVGProps<SVGSVGElement>>> = {
  move: HandIcon,
  reveal: EyeIcon,
  hide: EyeOffIcon,
  wall: WallIcon,
  door: DoorIcon,
  erase: EraserIcon,
  pin: PinIcon,
  light: LampIcon,
  measure: RulerIcon,
  template: ShapesIcon,
  draw: PenIcon,
  note: NoteIcon,
  ping: PingIcon,
  view: EyeIcon,
};
/** The rail's short labels: each is a word of the tool's full name, which the button keeps as its name. */
/** One key per tool in Play's rail: the first letter of its short name where it's free. */
export const TOOL_KEYS: Partial<Record<MapTool, string>> = { move: "v", reveal: "r", hide: "h", wall: "w", door: "o", erase: "e", pin: "i", light: "l", measure: "m", template: "t", draw: "d", note: "n", ping: "p" };
export const TOOL_SHORT: Record<MapTool, string> = { move: "Move", reveal: "Reveal", hide: "Hide", wall: "Walls", door: "Doors", erase: "Erase", pin: "Pins", light: "Lights", measure: "Measure", template: "Templates", draw: "Draw", note: "Notes", ping: "Ping", view: "View" };

/**
 * One map's tools and view. In Play mode (`play`) it keeps what a session needs (tools, pins, exploring, tokens)
 * and leaves grid setup and deleting the map to Prepare.
 */
export function MapEditor({
  campaign,
  map,
  update,
  onDeleted,
  play = false,
  side = null,
  onMake,
}: {
  campaign: StudioCampaign;
  map: MapScene;
  update: (fn: (c: StudioCampaign) => StudioCampaign) => void;
  onDeleted: () => void;
  play?: boolean;
  /** In Play on a wide screen: where the map's settings and tokens go (the side panel's Map tab). */
  side?: HTMLElement | null;
  /** A map made in the map maker: opens it there to change. */
  onMake?: () => void;
}) {
  const [tiles, setTiles] = useState<{ tx: number; ty: number; url: string }[]>([]);
  const [tool, setTool] = useState<MapTool>("move");
  // Condition markers: every creature's in the fight, hidden ones too, and the party's.
  const conditions = useMemo(() => campaignTokenConditions(campaign, map.tokens), [campaign.combat, campaign.members, map.tokens]); // eslint-disable-line react-hooks/exhaustive-deps
  // Hit point bars on the creatures in the fight, for the DM's eyes.
  const health = useMemo(() => tokenHealth(campaign.combat ?? null), [campaign.combat]);
  const live = campaign.activeMapId === map.id;
  const [templateSpec, setTemplateSpec] = useState<TemplateSpec>({ shape: "sphere", size: 20 });
  const [templateSecret, setTemplateSecret] = useState(false);
  const [drawStyle, setDrawStyle] = useState<DrawStyle>(DEFAULT_DRAW_STYLE);
  // The Doors tool locking or unlocking doors instead of opening and closing them.
  const [locking, setLocking] = useState(false);
  const [noteText, setNoteText] = useState("");
  const [noteHint, setNoteHint] = useState<string | null>(null);
  // Drawings and pings the DM keeps to their own side (and co-DMs'): never sent to players or the display.
  const [drawSecret, setDrawSecret] = useState(false);
  const drawings = useMemo((): ShownDrawing[] => (live ? liveDrawings(campaign).map((d) => ({ ...d, label: d.byName, dmOnly: d.dmOnly })) : []), [live, campaign.drawings, campaign.activeMapId]); // eslint-disable-line react-hooks/exhaustive-deps
  const pings = useMemo(() => (live ? livePings(campaign).map((x) => ({ id: x.id, x: x.x, y: x.y, label: x.byName })) : []), [live, campaign.pings, campaign.activeMapId]); // eslint-disable-line react-hooks/exhaustive-deps
  const myLastDrawing = [...drawings].reverse().find((d) => (campaign.drawings ?? []).find((x) => x.id === d.id)?.by.kind === "dm");
  const [grid, setGridDraft] = useState({ size: String(map.grid.size), offsetX: String(map.grid.offsetX), offsetY: String(map.grid.offsetY), kind: gridKind(map) });
  const kind = gridKind(map);
  // With no grid, fog, walls and doors still use invisible squares; the tools call them areas.
  const cellWord = kind === "square" ? "squares" : kind === "none" ? "areas" : "hexes";
  const cellOne = kind === "square" ? "square" : kind === "none" ? "area" : "hex";
  const narrow = !useWideTable();
  // Play on a wide screen: tools in a rail beside the map, settings and tokens in the side panel (ADR 0010).
  const rail = play && !narrow;
  const tools: [MapTool, string][] = [
    ["move", "Move tokens"],
    ["reveal", `Reveal ${cellWord}`],
    ["hide", `Hide ${cellWord}`],
    ["wall", "Draw walls"],
    ["door", "Doors"],
    ["erase", "Erase walls"],
    ["pin", "Pins"],
    ...(map.dark ? ([["light", "Lights"]] as [MapTool, string][]) : []),
    ["measure", "Measure"],
    // Templates, drawings and pings are play state of the map players see.
    ...(live
      ? ([
          ["template", "Templates"],
          ["draw", "Draw"],
          ["note", "Notes"],
          ["ping", "Ping"],
        ] as [MapTool, string][])
      : []),
  ];
  const [lightReach, setLightReach] = useState(8);
  // Keys for the rail's tools in Play, and ? for the list of them. Never while typing, or with a dialog open.
  const [help, setHelp] = useState(false);
  const toolsRef = useRef(tools);
  toolsRef.current = tools;
  useEffect(() => {
    if (!rail) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable='true'], [role='dialog']")) return;
      if (e.key === "?") {
        e.preventDefault();
        setHelp(true);
        return;
      }
      const t = (Object.keys(TOOL_KEYS) as MapTool[]).find((k) => TOOL_KEYS[k] === e.key.toLowerCase());
      if (t && toolsRef.current.some(([x]) => x === t)) {
        e.preventDefault();
        setTool(t);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [rail]);
  useEffect(() => {
    if ((!map.dark && tool === "light") || (!live && (tool === "template" || tool === "draw" || tool === "note" || tool === "ping"))) setTool("move");
  }, [map.dark, live, tool]);
  const [creature, setCreature] = useState("");
  const [hiddenCreature, setHiddenCreature] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pinText, setPinText] = useState("");
  const [pinLayer, setPinLayer] = useState<PinLayer>("dm");
  const [pinHint, setPinHint] = useState<string | null>(null);
  // What the DM shows on their own map. Players' views never change with these.
  const [show, setShow] = useState({ shading: true, walls: true, myPins: true });
  const templates = useMemo(() => (live ? liveTemplates(campaign) : []), [live, campaign.templates, campaign.activeMapId]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownTemplates = useMemo((): ShownTemplate[] => templates.map((t) => ({ ...t, label: t.byName, dmOnly: t.dmOnly })), [templates]);
  const revealed = useMemo(() => new Set(map.revealed), [map.revealed]);
  const walls = useMemo(() => new Set(map.walls ?? []), [map.walls]);
  const exploring = map.explore?.on ?? false;
  // A dark map: what the party sees now, so the DM sees the dark as players do.
  const seen = useMemo(() => (map.dark ? new Set(partyVision(map)) : undefined), [map]);
  const [radius, setRadius] = useState(String(map.explore?.radius ?? 0));
  const missingParty = Object.values(campaign.members).filter((m) => m.character && !map.tokens.some((t) => t.memberId === m.userId));
  const members = campaign.members;
  const memberList = Object.values(members);

  useEffect(() => {
    void loadTiles(map.id).then((all) =>
      setTiles(
        [...all].map(([key, url]) => {
          const [tx, ty] = key.split(":").map(Number);
          return { tx: tx!, ty: ty!, url };
        }),
      ),
    );
  }, [map.id]);

  const center = { x: Math.floor(columns(map) / 2), y: Math.floor(rows(map) / 2) };
  // A party token placed on a map revealed as the party explores shows what it can see at once.
  const addToken = (t: Omit<Token, "id">) => update((c) => ({ ...c, ...explore(saveToken(c, map.id, { ...t, id: newId() }), map.id) }));

  // The party's missing tokens: in Play this sits above the map, where a scene that just began needs it.
  const addParty = missingParty.length > 0 && (
    <button
      className="btn"
      onClick={() => missingParty.forEach((m, i) => addToken(partyToken(m, center.x + i, center.y, PARTY_COLORS[(map.tokens.length + i) % PARTY_COLORS.length]!)))}
    >
      Add party tokens ({missingParty.map((m) => m.character!.name).join(", ")})
    </button>
  );
  const showRow = (
    <>
      <div className="row">
        <button className={live ? "btn" : "btn btn-primary"} onClick={() => update((c) => ({ ...c, ...setActiveMap(c, live ? null : map.id) }))}>
          {live ? "Stop showing this map" : "Show this map to players"}
        </button>
        <span className="muted small" style={{ alignSelf: "center" }}>
          {map.revealed.length} of {columns(map) * rows(map)} {cellWord} revealed
        </span>
        {onMake && !play && (
          <button className="btn" onClick={onMake}>
            Change in the map maker
          </button>
        )}
      </div>
    </>);
  const hint = (
    <>
      <p className="muted small" style={{ margin: 0 }}>
        {
          {
            move: kind === "none" ? "Drag any token anywhere." : `Drag any token to a ${cellOne}.`,
            reveal: `Drag across ${cellWord} to show them to players.`,
            hide: `Drag across ${cellWord} to hide them again.`,
            wall: `Drag across ${cellWord} that block sight. Players never see walls; they only affect exploring.`,
            door: locking
              ? `Tap a door to lock or unlock it. Players can't open a locked door: they're told it's locked, and so are you, in the chat. You can still open it.`
              : `Tap a ${cellOne} to add a closed door, tap again to open it, and again to close it.`,
            erase: "Drag across walls and doors to remove them.",
            light: `Tap a ${cellOne} to place a light there; tap it again to take it away. Players see what it lights, never the light's marker.`,
            pin: `Tap a ${cellOne} to place the pin there. Tap a pin's ${cellOne} again to remove it. Players see their pins once the ${cellOne} is revealed.`,
            template: "",
            draw: "Draw on the map with your finger or mouse. Everyone at the table sees it until the map stops being shown.",
            note: `Type a note, then tap where it goes on the map.`,
            ping: "Tap the map to point everyone there for a moment.",
            measure: kind === "square" ? "Drag from one square to another to measure. Diagonal steps count 5 feet." : kind === "none" ? "Drag between any two points to measure in a straight line." : "Drag from one hex to another to measure. Each hex counts 5 feet.",
            view: "",
          }[tool]
        }
      </p>
    </>);
  const toolOptions = (
    <>
      {tool === "pin" && (
        <div className="row" style={{ alignItems: "end" }}>
          <label className="field" style={{ flex: 1, minWidth: 180 }}>
            <span>Pin text</span>
            <input className="input" value={pinText} maxLength={PIN_TEXT_MAX} onChange={(e) => setPinText(e.target.value)} placeholder="Trap: poison needle" />
          </label>
          <div role="group" aria-label="Who sees the pin" className="row" style={{ gap: 6 }}>
            <button type="button" className="chip" aria-pressed={pinLayer === "dm"} onClick={() => setPinLayer("dm")}>
              Only you
            </button>
            <button type="button" className="chip" aria-pressed={pinLayer === "players"} onClick={() => setPinLayer("players")}>
              Players too
            </button>
          </div>
        </div>
      )}
      {pinHint && tool === "pin" && <p className="notice small">{pinHint}</p>}
      {tool === "template" && (
        <TemplateTools
          spec={templateSpec}
          onSpec={setTemplateSpec}
          rows={templates.map((t) => ({ id: t.id, label: t.byName, spec: t, covers: tokensInTemplate(map, t, map.tokens).map((k) => k.name), canRemove: true, dmOnly: t.dmOnly }))}
          onRemove={(id) => update((c) => ({ ...c, ...(removeTemplate(c, { kind: "dm" }, id) ?? c) }))}
          onClear={() => update((c) => ({ ...c, ...clearTemplates(c) }))}
          secret={{ on: templateSecret, set: setTemplateSecret, label: "Only you" }}
        />
      )}
      {tool === "door" && (
        <button type="button" className="chip" aria-pressed={locking} onClick={() => setLocking(!locking)}>
          Lock or unlock
        </button>
      )}
      {(tool === "draw" || tool === "note") && (
        <DrawTools
          note={tool === "note"}
          style={drawStyle}
          onStyle={setDrawStyle}
          text={noteText}
          onText={(t) => {
            setNoteText(t);
            setNoteHint(null);
          }}
          onUndo={myLastDrawing ? () => update((c) => ({ ...c, ...(removeDrawing(c, { kind: "dm" }, myLastDrawing.id) ?? c) })) : undefined}
          onClear={drawings.length ? () => update((c) => ({ ...c, ...clearDrawings(c, { kind: "dm" }) })) : undefined}
          clearLabel="Clear all drawings"
          secret={{ on: drawSecret, set: setDrawSecret, label: "Only you" }}
        />
      )}
      {noteHint && tool === "note" && <p className="notice small">{noteHint}</p>}
      {tool === "ping" && (
        <button type="button" className="chip" aria-pressed={drawSecret} onClick={() => setDrawSecret(!drawSecret)}>
          Only you
        </button>
      )}
      {tool === "light" && (
        <label className="field" style={{ maxWidth: 320 }}>
          <span>Light to place</span>
          <select className="input" value={lightReach} onChange={(e) => setLightReach(Number(e.target.value))}>
            {LIGHTS.map(([n, name]) => (
              <option key={n} value={n}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
    </>);
  const mapView = (
    <>
      <MapView
        fit={rail ? "contain" : "width"}
        label={`${map.name}, as you see it`}
        map={map}
        tiles={tiles}
        tokens={map.tokens}
        revealed={show.shading ? revealed : undefined}
        tool={tool}
        canMove={() => tool === "move"}
        walls={show.walls ? walls : undefined}
        doors={show.walls ? (map.doors ?? []).map((d) => ({ x: d.index % columns(map), y: Math.floor(d.index / columns(map)), open: d.open, locked: d.locked })) : undefined}
        pins={(map.pins ?? []).filter((p) => show.myPins || p.layer === "players")}
        onPin={(x, y) => {
          const here = (map.pins ?? []).find((p) => p.x === x && p.y === y && p.layer === pinLayer);
          if (here) {
            setPinHint(null);
            update((c) => ({ ...c, ...removePin(c, map.id, here.id) }));
          } else if (!pinText.trim()) setPinHint("Type the pin's text first, then tap where it goes.");
          else {
            setPinHint(null);
            update((c) => ({ ...c, ...placePin(c, map.id, { id: newId(), x, y, label: pinText, layer: pinLayer }) }));
          }
        }}
        seen={show.shading ? seen : undefined}
        lights={map.dark ? map.lights ?? [] : undefined}
        onLight={(x, y) => update((c) => ({ ...c, ...toggleLight(c, map.id, { id: newId(), x, y, radius: lightReach }) }))}
        activeTokenId={campaign.activeMapId === map.id ? actingTokenId(campaign) : null}
        conditions={conditions}
        health={health}
        // In Prepare, a creature a fight left behind becomes part of the prepared map once the DM moves it.
        onMove={(t, x, y) => update((c) => ({ ...c, ...explore(saveToken(c, map.id, { ...(play ? t : placedByDm(t)), x, y }), map.id) }))}
        onPaint={(cells, paintTool) =>
          update((c) => ({
            ...c,
            ...(paintTool === "wall" || paintTool === "erase" ? setWalls(c, map.id, cells, paintTool === "wall") : setRevealed(c, map.id, cells, paintTool === "reveal")),
          }))
        }
        onDoor={(x, y) =>
          update((c) => {
            if (!locking) return { ...c, ...cycleDoor(c, map.id, x, y) };
            const door = (map.doors ?? []).find((d) => d.index === y * columns(map) + x);
            return door ? { ...c, ...setDoorLock(c, map.id, x, y, !door.locked) } : { ...c, ...setDoorLock(cycleDoor(c, map.id, x, y), map.id, x, y, true) };
          })
        }
        templates={shownTemplates}
        drawings={drawings}
        drawStyle={drawStyle}
        onDraw={(d) => update((c) => ({ ...c, ...(placeDrawing(c, { kind: "dm" }, d, newId, { dmOnly: drawSecret }) ?? c) }))}
        onNote={(at) => {
          if (!noteText.trim()) return setNoteHint("Type the note first, then tap where it goes.");
          update((c) => ({ ...c, ...(placeDrawing(c, { kind: "dm" }, { kind: "text", points: [at], colour: drawStyle.colour, width: drawStyle.width, text: noteText }, newId, { dmOnly: drawSecret }) ?? c) }));
          setNoteText("");
        }}
        pings={pings}
        onPing={(at) => update((c) => ({ ...c, ...(ping(c, { kind: "dm" }, at, newId, { dmOnly: drawSecret }) ?? c) }))}
        templateSpec={templateSpec}
        onTemplate={tool === "template" ? (t) => update((c) => ({ ...c, ...(placeTemplate(c, { kind: "dm" }, t, newId, { dmOnly: templateSecret }) ?? c) })) : undefined}
      />
    </>);
  const mapSettings = (
    <>
      <div className="row" role="group" aria-label="Show on your map" style={{ gap: 6, alignItems: "center" }}>
        <span className="muted small">On your map:</span>
        <button type="button" className="chip" aria-pressed={show.shading} onClick={() => setShow({ ...show, shading: !show.shading })}>
          Shading
        </button>
        <button type="button" className="chip" aria-pressed={show.walls} onClick={() => setShow({ ...show, walls: !show.walls })}>
          Walls and doors
        </button>
        <button type="button" className="chip" aria-pressed={show.myPins} onClick={() => setShow({ ...show, myPins: !show.myPins })}>
          Your pins
        </button>
      </div>
      <div className="row" style={{ alignItems: "end" }}>
        <label className="row" style={{ alignItems: "center", gap: 8, minHeight: 44 }}>
          <input
            type="checkbox"
            checked={exploring}
            onChange={(e) => update((c) => ({ ...c, ...setExplore(c, map.id, { on: e.target.checked, radius: Number(radius) || 0 }) }))}
          />
          <span>Reveal as the party explores</span>
        </label>
        <label className="field" style={{ width: 150 }}>
          <span>Sight in {cellWord}</span>
          <input
            className="input"
            inputMode="numeric"
            value={radius}
            onChange={(e) => setRadius(e.target.value)}
            onBlur={() => update((c) => ({ ...c, ...setExplore(c, map.id, { on: exploring, radius: Number(radius) || 0 }) }))}
          />
        </label>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        When on, {cellWord} the party's tokens can see are revealed as they move. Walls and closed doors block sight; a sight of 0 means no limit. Revealed {cellWord} stay revealed.
      </p>
      <label className="row" style={{ alignItems: "center", gap: 8, minHeight: 44 }}>
        <input type="checkbox" checked={map.dark ?? false} onChange={(e) => update((c) => ({ ...c, ...setDark(c, map.id, e.target.checked) }))} />
        <span>This map is dark</span>
      </label>
      <p className="muted small" style={{ margin: 0 }}>
        {map.dark
          ? `The party sees only what light reaches, and what's within a character's darkvision. Place lights with the Lights tool, and give tokens a torch below. What they saw before stays on their map, dimmed, and creatures there are hidden.`
          : `A dark map hides what the party has no light to see.`}
      </p>
    </>);
  const tokenList = (
    <>
      <h3>Tokens</h3>
      <ul className="rows" aria-label="Tokens">
        {map.tokens.map((t) => (
          <li key={t.id} className="resource spread">
            <span>
              <span className="token-dot" style={{ background: t.color }} /> {t.name}
              <span className="muted small">{t.memberId ? ", player" : t.hidden ? ", hidden from players" : t.controller ? `, moved by ${members[t.controller]?.playerName ?? "a player who left"}` : ""}</span>
            </span>
            <span className="row">
              {map.dark && (
                <select className="input input-small" aria-label={`Light ${t.name} carries`} value={t.light ?? 0} onChange={(e) => update((c) => ({ ...c, ...setTokenSight(c, map.id, t.id, { light: Number(e.target.value) }) }))}>
                  <option value={0}>No light</option>
                  {LIGHTS.filter(([n]) => n !== 6).map(([n, name]) => (
                    <option key={n} value={n}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
              {map.dark && (t.memberId || t.controller) && (
                <select className="input input-small" aria-label={`${t.name}'s darkvision`} value={t.darkvision ?? 0} onChange={(e) => update((c) => ({ ...c, ...setTokenSight(c, map.id, t.id, { darkvision: Number(e.target.value) }) }))}>
                  {DARKVISION.map(([n, name]) => (
                    <option key={n} value={n}>
                      {name}
                    </option>
                  ))}
                  {t.darkvision && !DARKVISION.some(([n]) => n === t.darkvision) ? <option value={t.darkvision}>Darkvision {t.darkvision * FEET_PER_SQUARE} ft</option> : null}
                </select>
              )}
              {!t.memberId && memberList.length > 0 && (
                // A familiar, a summoned creature or a mount: one player moves it, and it scouts for the party.
                <select className="input input-small" aria-label={`Who moves ${t.name}`} value={t.controller ?? ""} onChange={(e) => update((c) => ({ ...c, ...setTokenController(c, map.id, t.id, e.target.value || null) }))}>
                  <option value="">Only you</option>
                  {memberList.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.playerName}
                    </option>
                  ))}
                </select>
              )}
              {!t.memberId && (
                <button className="btn btn-quiet small" onClick={() => update((c) => ({ ...c, ...saveToken(c, map.id, { ...t, hidden: !t.hidden }) }))}>
                  {t.hidden ? "Reveal" : "Hide"}
                </button>
              )}
              <button className="btn btn-quiet small" aria-label={`Remove ${t.name}`} onClick={() => update((c) => ({ ...c, ...removeToken(c, map.id, t.id) }))}>
                Remove
              </button>
            </span>
          </li>
        ))}
      </ul>
      {!rail && addParty}
      <form
        className="row"
        style={{ alignItems: "end" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!creature.trim()) return;
          addToken({ name: creature.trim().slice(0, 40), x: center.x, y: center.y, memberId: null, hidden: hiddenCreature, color: CREATURE_COLOR });
          setCreature("");
        }}
      >
        <label className="field" style={{ flex: 1, minWidth: 140 }}>
          <span>Creature token</span>
          <input className="input" value={creature} onChange={(e) => setCreature(e.target.value)} placeholder="Ogre" />
        </label>
        <label className="row" style={{ alignItems: "center", gap: 6, minHeight: 44 }}>
          <input type="checkbox" checked={hiddenCreature} onChange={(e) => setHiddenCreature(e.target.checked)} />
          <span>Hidden</span>
        </label>
        <button className="btn" disabled={!creature.trim()}>
          Add token
        </button>
      </form>
    </>);
  if (rail)
    return (
      <div className="map-work">
        <nav className="map-rail" aria-label="Map tools">
          <div role="group" aria-label="Map tool" className="map-rail-tools">
            {tools.map(([t, name]) => {
              const Icon = TOOL_ICONS[t];
              return (
                <button key={t} className="rail-btn" aria-pressed={tool === t} aria-label={name} aria-keyshortcuts={TOOL_KEYS[t]?.toUpperCase()} title={TOOL_KEYS[t] ? `${name} (${TOOL_KEYS[t]!.toUpperCase()})` : name} onClick={() => setTool(t)}>
                  <Icon width={20} height={20} />
                  <span>{TOOL_SHORT[t]}</span>
                </button>
              );
            })}
          </div>
          <span className="map-rail-gap" />
          <button className="rail-btn" aria-keyshortcuts="?" onClick={() => setHelp(true)}>
            <span aria-hidden="true" className="rail-key">?</span>
            <span>Keys</span>
          </button>
        </nav>
        {help && (
          <Drawer title="Keys and commands" onClose={() => setHelp(false)}>
            <h3>Map tools</h3>
            <dl className="keys">
              {tools
                .filter(([t]) => TOOL_KEYS[t])
                .map(([t, name]) => (
                  <div key={t}>
                    <dt>
                      <kbd>{TOOL_KEYS[t]!.toUpperCase()}</kbd>
                    </dt>
                    <dd>{name}</dd>
                  </div>
                ))}
              <div>
                <dt>
                  <kbd>?</kbd>
                </dt>
                <dd>This list</dd>
              </div>
            </dl>
            <h3>In the chat</h3>
            <dl className="keys">
              {[
                ["/r 1d20+5 Stealth", "Roll for the table"],
                ["/gr 1d20", "Roll in secret"],
                ["/w Wren text", "Whisper to someone by name"],
                ["/em grins", "An action"],
                ["/desc The bell tolls.", "Narration, without a name"],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>
                    <kbd>{k}</kbd>
                  </dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </Drawer>
        )}
        <div className="map-middle">
          <div className="map-options">
            {hint}
            {toolOptions}
            {addParty}
          </div>
          {mapView}
        </div>
        {side &&
          createPortal(
            <div className="stack">
              {showRow}
              <div className="row">
                <button className="btn" onClick={() => update((c) => ({ ...c, ...revealAll(c, map.id, true) }))}>
                  Reveal all
                </button>
                <button className="btn" onClick={() => update((c) => ({ ...c, ...revealAll(c, map.id, false) }))}>
                  Hide all
                </button>
              </div>
              {mapSettings}
              {tokenList}
            </div>,
            side,
          )}
      </div>
    );

  return (
    <div className="stack" style={{ marginTop: 12 }}>
      {showRow}
      {narrow ? (
        // A phone: one picker and one menu instead of three rows of buttons above the map (docs/design.md).
        <div className="row" style={{ alignItems: "end", flexWrap: "nowrap" }}>
          <label className="field" style={{ flex: 1, minWidth: 0 }}>
            <span>Tool</span>
            <select className="input" aria-label="Map tool" value={tool} onChange={(e) => setTool(e.target.value as MapTool)}>
              {tools.map(([t, name]) => (
                <option key={t} value={t}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <details className="menu">
            <summary className="btn">More</summary>
            <div className="menu-list">
              <button className="btn btn-quiet" onClick={() => update((c) => ({ ...c, ...revealAll(c, map.id, true) }))}>
                Reveal all
              </button>
              <button className="btn btn-quiet" onClick={() => update((c) => ({ ...c, ...revealAll(c, map.id, false) }))}>
                Hide all
              </button>
            </div>
          </details>
        </div>
      ) : (
        <div className="row" role="group" aria-label="Map tool">
          {tools.map(([t, name]) => (
            <button key={t} className="chip" aria-pressed={tool === t} onClick={() => setTool(t)}>
              {name}
            </button>
          ))}
          <button className="chip chip-quiet" onClick={() => update((c) => ({ ...c, ...revealAll(c, map.id, true) }))}>
            Reveal all
          </button>
          <button className="chip chip-quiet" onClick={() => update((c) => ({ ...c, ...revealAll(c, map.id, false) }))}>
            Hide all
          </button>
        </div>
      )}
      {hint}
      {toolOptions}
      {mapView}
      {mapSettings}
      {!play && (
      <details>
        <summary style={{ cursor: "pointer" }}>Grid</summary>
        <form
          className="row"
          style={{ alignItems: "end", marginTop: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            update((c) => ({ ...c, ...setGrid(c, map.id, { size: Number(grid.size) || map.grid.size, offsetX: Number(grid.offsetX) || 0, offsetY: Number(grid.offsetY) || 0, kind: grid.kind }) }));
          }}
        >
          <label className="field" style={{ width: 190 }}>
            <span>Grid shape</span>
            <select className="input" value={grid.kind} onChange={(e) => setGridDraft({ ...grid, kind: e.target.value as GridKind })}>
              <option value="square">Squares</option>
              <option value="hex-rows">Hexes in rows (pointed tops)</option>
              <option value="hex-columns">Hexes in columns (flat tops)</option>
              <option value="none">No grid</option>
            </select>
          </label>
          <label className="field" style={{ width: 110 }}>
            <span>{grid.kind === "square" ? "Square size (px)" : grid.kind === "hex-rows" ? "Hex width (px)" : grid.kind === "hex-columns" ? "Hex height (px)" : "Pixels per 5 feet"}</span>
            <input className="input" inputMode="numeric" value={grid.size} onChange={(e) => setGridDraft({ ...grid, size: e.target.value })} />
          </label>
          <label className="field" style={{ width: 90 }}>
            <span>Shift right</span>
            <input className="input" inputMode="numeric" value={grid.offsetX} onChange={(e) => setGridDraft({ ...grid, offsetX: e.target.value })} />
          </label>
          <label className="field" style={{ width: 90 }}>
            <span>Shift down</span>
            <input className="input" inputMode="numeric" value={grid.offsetY} onChange={(e) => setGridDraft({ ...grid, offsetY: e.target.value })} />
          </label>
          <button className="btn">Apply grid</button>
        </form>
        <p className="muted small">
          {grid.kind === "none"
            ? "Tokens move freely and distances are straight lines. Pixels per 5 feet sets the scale, and the size of the areas you reveal and wall off."
            : `Match the grid drawn on your map.${grid.kind === "square" ? "" : ` For hexes, the size is the distance between the centres of two neighbouring hexes in a ${grid.kind === "hex-columns" ? "column" : "row"}.`}`}{" "}
          Changing the grid hides everything again and clears walls and doors.
        </p>
      </details>
      )}
      {tokenList}
      {!play && (
      <div>
        {confirmDelete ? (
          <span className="row">
            <button
              className="btn btn-danger"
              onClick={() => {
                void deleteTiles(map.id);
                update((c) => ({ ...c, ...removeMap(c, map.id) }));
                onDeleted();
              }}
            >
              Delete {map.name}
            </button>
            <button className="btn" onClick={() => setConfirmDelete(false)}>
              Keep it
            </button>
          </span>
        ) : (
          <button className="btn btn-quiet" onClick={() => setConfirmDelete(true)}>
            Delete map
          </button>
        )}
      </div>
      )}
    </div>
  );
}
