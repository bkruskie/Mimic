/**
 * The table, from a player's seat: the map as large as the screen allows, with the game around it (docs/design.md).
 * A phone in portrait shows the map between a one-line status bar and the sheet's tabs; party and journal open as
 * drawers. Anything wider (a tablet, a laptop) shows the map beside a side panel the player can resize or fold
 * away, and the layout is remembered on this device. A phone on its side gives the map the whole screen under a
 * one-line bar; the same panel slides in over the map from the right and starts folded away.
 */
import { PLAYER_TEMPLATE_LIMIT, characterConditions, controls, tokenConditions, tokensInTemplate, type TemplateSpec } from "@mimicbox/table";
import type { Character, DerivedSheet } from "@mimicbox/ruleset-dnd5e";
import { useMemo, useState, type ReactNode } from "react";
import { MapView } from "../components/MapView";
import { TemplateTools } from "../components/TemplateTools";
import { DEFAULT_DRAW_STYLE, DrawTools, type DrawStyle } from "../components/DrawTools";
import { PanelToggle, SidePanel, usePanelLayout, useWideTable } from "../components/SidePanel";

export { useWideTable };
import { ScrollIcon } from "../lib/icons";
import { useTable } from "../lib/table";
import { ChatPanel, SafetyPanel, CombatBanner, DmSoundControl, JournalPanel, PartyPanel, tableStatusText } from "./TablePanels";

const SHORT_STATUS: Record<string, string> = { connected: "Connected", waiting: "Waiting", connecting: "Connecting", denied: "Not let in", error: "Can't connect", idle: "Not connected" };
const PANEL_TABS = ["party", "chat", "journal"] as const;

export function TableView({
  character,
  sheet,
  wide,
  overlay = false,
  onSheet,
  onHp,
  onParty,
  onJournal,
  onRollInitiative,
}: {
  character: Character;
  sheet: DerivedSheet;
  /** Map and side panel side by side; otherwise the phone layout. */
  wide: boolean;
  /** A phone on its side: the side panel slides in over the map instead of taking width from it. */
  overlay?: boolean;
  /** Back to the sheet: shown when there are no sheet tabs below (wide screens). */
  onSheet: (() => void) | null;
  onHp: () => void;
  onParty: () => void;
  onJournal: () => void;
  onRollInitiative: () => void;
}) {
  const table = useTable();
  const [tool, setTool] = useState<"view" | "measure" | "template" | "draw" | "note" | "ping">("view");
  const [drawStyle, setDrawStyle] = useState<DrawStyle>(DEFAULT_DRAW_STYLE);
  const [noteText, setNoteText] = useState("");
  const [noteHint, setNoteHint] = useState(false);
  const [templateSpec, setTemplateSpec] = useState<TemplateSpec>({ shape: "cone", size: 15 });
  const beside = usePanelLayout("mimicbox:table-layout", PANEL_TABS, { open: true, width: 320, tab: "party" });
  // Over the map, the panel is remembered on its own and starts folded, so the map comes first.
  const over = usePanelLayout("mimicbox:table-layout-sideways", PANEL_TABS, { open: false, width: 300, tab: "party" });
  const [layout, setLayout] = overlay ? over : beside;
  const hasJournal = table.world.length > 0;
  const tab = layout.tab === "journal" && hasJournal ? "journal" : layout.tab === "chat" ? "chat" : "party";
  const campaign = table.invite?.campaign ?? "the game";
  const hp = sheet.hp;
  // Condition markers: creatures' from the turn order, the party's from their summaries, and this player's own live.
  const { conditions: own, exhaustion } = character.state;
  const conditions = useMemo(() => {
    const party = new Map(table.party.map((m) => [m.userId, m.character ? characterConditions(m.character) : null]));
    const mine = characterConditions({ conditions: own, exhaustion });
    return tokenConditions(table.map?.tokens ?? [], table.combat?.order, (id) => (id === table.memberId ? mine : party.get(id)));
  }, [table.map?.tokens, table.combat, table.party, table.memberId, own, exhaustion]);
  const tools = table.map && (
    <div className="table-tools" role="group" aria-label="Map tool">
      <button className="chip" aria-pressed={tool === "view"} onClick={() => setTool("view")} title="Drag your token to move it. Tap a door next to it to open or close it.">
        Move my token
      </button>
      <button className="chip" aria-pressed={tool === "measure"} onClick={() => setTool("measure")} title="Drag between two points to measure.">
        Measure
      </button>
      <button className="chip" aria-pressed={tool === "template"} onClick={() => setTool("template")} title="Place a spell's area on the map for everyone to see.">
        Templates
      </button>
      <button className="chip" aria-pressed={tool === "draw"} onClick={() => setTool("draw")} title="Draw on the map for everyone to see.">
        Draw
      </button>
      <button className="chip" aria-pressed={tool === "note"} onClick={() => setTool("note")} title="Put a short note on the map for everyone to see.">
        Note
      </button>
      <button className="chip" aria-pressed={tool === "ping"} onClick={() => setTool("ping")} title="Tap the map to point everyone there for a moment.">
        Ping
      </button>
    </div>
  );
  const templates = table.map?.templates;
  const mine = (templates ?? []).filter((t) => t.mine).length;
  const full = mine >= PLAYER_TEMPLATE_LIMIT ? `You have ${PLAYER_TEMPLATE_LIMIT} templates on the map. Remove one to place another.` : null;
  const templateRows = useMemo(
    () =>
      table.map
        ? (templates ?? []).map((t) => ({ id: t.id, label: t.label, spec: t, covers: tokensInTemplate(table.map!, t, table.map!.tokens).map((k) => k.name), canRemove: t.mine }))
        : [],
    [templates, table.map],
  );

  return (
    <div className={`table-view ${wide ? "wide" : ""} ${overlay ? "sideways" : ""}`}>
      <header className="table-bar">
        {onSheet && (
          <button className="btn btn-quiet table-bar-btn" onClick={onSheet}>
            <ScrollIcon width={20} height={20} />
            Sheet
          </button>
        )}
        <h1 className={wide && !overlay ? "table-bar-name" : "visually-hidden"}>{character.name}</h1>
        <button className="table-hp" onClick={onHp}>
          <span className="table-hp-bar" aria-hidden="true">
            <span style={{ width: `${hp.max.value ? Math.max(0, Math.min(100, (hp.current / hp.max.value) * 100)) : 0}%` }} />
          </span>
          HP {hp.current}/{hp.max.value}
          {hp.temp ? ` +${hp.temp}` : ""}
          <span className="visually-hidden">. Change hit points.</span>
        </button>
        <span className="table-bar-stat">AC {sheet.ac.value}</span>
        {/* On its side the bar is one short line: the tools sit above the map instead. */}
        {wide && !overlay && tools}
        <span className="table-bar-gap" />
        {/* On its side the bar keeps a one-word sound button, so the offer to hear the DM's sound is never hidden in the
            folded panel; the full control (with volume) is in the panel. */}
        {wide && !overlay && <DmSoundControl />}
        {overlay && <DmSoundControl compact />}
        {!wide && hasJournal && (
          <button className="chip" onClick={onJournal}>
            Journal
          </button>
        )}
        {wide ? (
          <PanelToggle open={layout.open} onToggle={() => setLayout((l) => ({ ...l, open: !l.open }))} />
        ) : (
          <span className={`chip chip-table table-status ${table.status}`} role="status" aria-label={tableStatusText(table.status, campaign)}>
            {SHORT_STATUS[table.status] ?? table.status}
          </span>
        )}
      </header>

      <main className="table-body">
        {/* On its side an open panel covers part of the map: the map rests until the panel folds away, so focus
            never lands on a token or button hidden under the panel, and a tap on the uncovered strip folds it. */}
        <div className="table-map" inert={overlay && layout.open}>
          {table.combat && <CombatBanner sheet={sheet} onRollInitiative={onRollInitiative} onOpen={wide ? () => setLayout((l) => ({ ...l, open: true, tab: "party" })) : onParty} />}
          {table.map ? (
            <>
              {(!wide || overlay) && tools}
              {(tool === "draw" || tool === "note") && (
                <DrawTools
                  note={tool === "note"}
                  style={drawStyle}
                  onStyle={setDrawStyle}
                  text={noteText}
                  onText={(t) => {
                    setNoteText(t);
                    setNoteHint(false);
                  }}
                  onClear={(table.map.drawings ?? []).some((d) => d.mine) ? () => table.removeDrawing(null) : undefined}
                  onUndo={(() => {
                    const last = [...(table.map.drawings ?? [])].reverse().find((d) => d.mine);
                    return last ? () => table.removeDrawing(last.id) : undefined;
                  })()}
                  clearLabel="Clear mine"
                />
              )}
              {noteHint && tool === "note" && <p className="notice small">Type the note first, then tap where it goes.</p>}
              {tool === "template" && <TemplateTools spec={templateSpec} onSpec={setTemplateSpec} rows={templateRows} onRemove={table.removeTemplate} full={full} />}
              <MapView
                fit={wide ? "contain" : "width"}
                tool={tool}
                label={`${table.map.name}, the parts you can see`}
                map={table.map}
                tiles={table.mapTiles}
                tokens={table.map.tokens}
                doors={table.map.doors ?? []}
                pins={table.map.pins ?? []}
                seen={table.map.seen ?? undefined}
                activeTokenId={table.map.activeTokenId ?? null}
                conditions={conditions}
                onDoor={tool === "view" ? (x, y) => table.toggleDoor(x, y) : undefined}
                canMove={(t) => table.memberId !== null && controls(t, table.memberId)}
                onMove={(t, x, y) => table.moveToken(t.id, x, y)}
                templates={templates}
                templateSpec={templateSpec}
                onTemplate={tool === "template" && !full ? table.placeTemplate : undefined}
                drawings={table.map.drawings}
                drawStyle={drawStyle}
                onDraw={tool === "draw" ? table.draw : undefined}
                onNote={
                  tool === "note"
                    ? (at) => {
                        if (!noteText.trim()) return setNoteHint(true);
                        table.draw({ kind: "text", points: [at], colour: drawStyle.colour, width: drawStyle.width, text: noteText });
                        setNoteText("");
                      }
                    : undefined
                }
                pings={table.map.pings}
                onPing={tool === "ping" ? table.pingMap : undefined}
              />
            </>
          ) : (
            <p className="table-empty muted">No map on the table yet. It appears here as soon as your DM shows one.</p>
          )}
          {!wide && (
            // A phone in portrait: whatever height the map doesn't need goes to the game around it.
            <section className="table-below" aria-label={campaign}>
              <h2 className="visually-hidden">{campaign}</h2>
              <DmSoundControl />
              <PartyPanel />
              <ChatPanel />
              <SafetyPanel />
            </section>
          )}
        </div>

        {overlay && layout.open && <div className="table-slide-scrim" onClick={() => setLayout((l) => ({ ...l, open: false }))} />}
        {wide && layout.open && (
          <SlideOver overlay={overlay}>
          <SidePanel width={layout.width} onWidth={(width) => setLayout((l) => ({ ...l, width }))} label="Side panel">
            {overlay && <DmSoundControl />}
            <div className="row table-panel-tabs" role="tablist" aria-label="Side panel">
              <button role="tab" className="chip" aria-selected={tab === "party"} onClick={() => setLayout((l) => ({ ...l, tab: "party" }))}>
                Party
              </button>
              <button role="tab" className="chip" aria-selected={tab === "chat"} onClick={() => setLayout((l) => ({ ...l, tab: "chat" }))}>
                Chat
              </button>
              {hasJournal && (
                <button role="tab" className="chip" aria-selected={tab === "journal"} onClick={() => setLayout((l) => ({ ...l, tab: "journal" }))}>
                  Journal
                </button>
              )}
            </div>
            {tab !== "chat" && <h2 className="table-panel-title">{tab === "journal" ? "Journal" : campaign}</h2>}
            {tab === "journal" ? (
              <JournalPanel />
            ) : tab === "chat" ? (
              <ChatPanel />
            ) : (
              <>
                <PartyPanel />
                <SafetyPanel />
              </>
            )}
          </SidePanel>
          </SlideOver>
        )}
      </main>
    </div>
  );
}

/** On a phone on its side, the side panel and its resize bar sit over the map's right-hand edge. */
function SlideOver({ overlay, children }: { overlay: boolean; children: ReactNode }) {
  return overlay ? <div className="table-slide">{children}</div> : <>{children}</>;
}
