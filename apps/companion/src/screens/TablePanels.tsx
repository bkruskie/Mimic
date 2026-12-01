/**
 * The game from the player's side: party and connection, the combat banner, and the journal. Each is a panel that
 * shows in a drawer on phones and in the table view's side panel on wider screens.
 */
import { DiceSyntaxError, describeRoll, formatModifier, roll } from "@mimicbox/dice";
import { ChatBox } from "../components/ChatBox";
import type { DerivedSheet } from "@mimicbox/ruleset-dnd5e";
import { go } from "../App";
import { Drawer } from "../components/Drawer";
import { HandoutPages } from "../components/HandoutPages";
import { characterConditions, conditionList, findByTitle, mentionsOf, parseMacro, trail, type ChatMacro, type PublicWorldEntry } from "@mimicbox/table";
import { useEffect, useId, useRef, useState } from "react";
import { SpeakerIcon, SpeakerOffIcon } from "../lib/icons";
import { Markdown, type WikiLink } from "../lib/markdown";
import { useTable, ROLL_AUDIENCES, type RollAudience } from "../lib/table";

export function tableStatusText(status: ReturnType<typeof useTable>["status"], campaign: string): string {
  switch (status) {
    case "connected":
      return `At ${campaign}`;
    case "waiting":
      return `Waiting for the DM of ${campaign}`;
    case "connecting":
      return `Connecting to ${campaign}`;
    case "denied":
      return `${campaign}: not let in`;
    case "error":
      return `${campaign}: can't connect`;
    default:
      return campaign;
  }
}

const AUDIENCE_LABELS: Record<RollAudience, string> = { everyone: "Everyone", dm: "The DM", self: "Just me" };

/** Where a roll went, as the player's own history and the roll's result say it. */
export const SENT_TO_TEXT: Record<RollAudience, string> = { everyone: "Sent to everyone", dm: "Sent to the DM only", self: "Just you: not sent" };

/**
 * "Rolls go to": everyone at the table, the DM only (for a secret check the DM asked for), or just this player.
 * Shown only in a game; the choice stays until it is changed.
 */
export function RollsGoTo() {
  const table = useTable();
  const labelId = useId();
  if (!table.seat) return null;
  const goesTo = table.rollGoesTo();
  return (
    <div className="rolls-go-to">
      <div className="row" role="group" aria-labelledby={labelId} style={{ gap: 6 }}>
        <span id={labelId} className="muted small">
          Rolls go to
        </span>
        {ROLL_AUDIENCES.map((a) => (
          <button key={a} type="button" className="chip" aria-pressed={table.rollAudience === a} onClick={() => table.setRollAudience(a)}>
            {AUDIENCE_LABELS[a]}
          </button>
        ))}
      </div>
      {table.rollAudience === "dm" && goesTo === "self" ? (
        <p className="notice small">The DM's app is older and can't keep rolls private, so your rolls stay with you. Ask the DM to update Mimic Box.</p>
      ) : table.rollAudience === "dm" ? (
        <p className="muted small">Only your DM sees your rolls until you change this. Other players and the table display don't.</p>
      ) : table.rollAudience === "self" ? (
        <p className="muted small">Your rolls stay on this device until you change this. Nobody else sees them, though an initiative roll still sets your place in the turn order.</p>
      ) : null}
    </div>
  );
}

/** The game as the player sees it: connection, turn order, party, handouts and table rolls. */
export function PartyPanel({ onLeft }: { onLeft?: () => void }) {
  const table = useTable();
  return (
    <>
      {table.problem ? (
        <p className="notice">{table.problem}</p>
      ) : (
        <p className="muted small" style={{ marginTop: 0 }}>
          {table.status === "connected"
            ? table.rollAudience === "everyone"
              ? "Connected to your DM. Your sheet and rolls are shared with the table as you play."
              : "Connected to your DM. Your sheet is shared with the DM as you play; your rolls go where you choose below."
            : table.status === "waiting"
              ? table.seat?.lan
                ? "The connection to the DM's computer dropped. Ask the DM for a new code and scan it to reconnect; nothing you do meanwhile is lost."
                : "Waiting for your DM's app. It connects by itself when the DM starts hosting."
              : "Connecting…"}
        </p>
      )}
      {table.clock && (
        <p className="table-clock">
          <span className="visually-hidden">Time in the game: </span>
          {table.clock}
        </p>
      )}
      {table.seat?.lan && table.status !== "connected" && (
        <button className="btn btn-primary" onClick={() => go({ name: "join", code: null })}>
          Scan a new code
        </button>
      )}
      {table.combat && (
        <>
          <h3>Combat, round {table.combat.round}</h3>
          <ol className="initiative" aria-label="Initiative order">
            {table.combat.order.map((c) => {
              // A player character's conditions come from the party's summary of it, as in the party list below.
              const pc = c.memberId ? table.party.find((m) => m.userId === c.memberId)?.character : null;
              const conditions = pc ? characterConditions(pc) : (c.conditions ?? []);
              return (
              <li key={c.id} aria-current={c.id === table.combat!.turnId ? "true" : undefined} className={c.memberId === table.memberId ? "you" : ""}>
                <span className="init">{c.initiative ?? "–"}</span>
                <span className="grow">
                  {c.name}
                  {conditions.length ? <span className="small turn-conditions">{conditionList(conditions)}</span> : null}
                </span>
                {c.id === table.combat!.turnId && <span className="small">Acting</span>}
              </li>
              );
            })}
          </ol>
        </>
      )}
      <h3 style={{ marginTop: 16 }}>Party</h3>
      {table.party.length === 0 && <p className="muted">No one else yet.</p>}
      <ul className="rows" aria-label="Party">
        {table.party.map((m) => (
          <li key={m.userId} className="resource">
            <div className="spread">
              <span>
                <strong>{m.character?.name ?? m.playerName}</strong>
                <br />
                <span className="muted small">
                  {m.character ? `${m.character.classSummary}, played by ${m.playerName}` : `${m.playerName} hasn't shared a character yet`}
                </span>
              </span>
              <span className={m.connected ? "small" : "muted small"}>{m.connected ? "Here" : "Away"}</span>
            </div>
            {m.character && (
              <div className="muted small" style={{ marginTop: 6 }}>
                HP {m.character.hp.current} of {m.character.hp.max}
                {m.character.hp.temp ? ` (+${m.character.hp.temp} temporary)` : ""}, AC {m.character.ac}
                {m.character.conditions.length ? `, ${m.character.conditions.join(", ")}` : ""}
              </div>
            )}
          </li>
        ))}
      </ul>
      {table.handouts.length > 0 && (
        <>
          <h3 style={{ marginTop: 16 }}>Handouts</h3>
          {[...table.handouts].reverse().map((h) => (
            <details key={h.id} className="feature" aria-label={h.title}>
              <summary>
                <span className="grow">{h.title}</span>
              </summary>
              {h.imageId &&
                (table.pictures[h.imageId] ? (
                  <img className="handout-image" src={table.pictures[h.imageId]} alt={h.title} />
                ) : (
                  <p className="muted small">The picture is on its way.</p>
                ))}
              <HandoutPages
                title={h.title}
                pages={h.pages ?? []}
                picture={(id, alt) => (table.pictures[id] ? <img className="handout-image" src={table.pictures[id]} alt={alt} /> : <p className="muted small">This page is on its way.</p>)}
              />
              <Markdown text={h.body} />
            </details>
          ))}
        </>
      )}
      <h3 style={{ marginTop: 16 }}>Table rolls</h3>
      <RollsGoTo />
      {table.rolls.length === 0 && <p className="muted">No rolls shared yet.</p>}
      <ul className="history" aria-label="Table rolls">
        {[...table.rolls].reverse().map((r) => (
          <li key={r.id}>
            <span className={`t ${r.flag ?? ""}`}>{r.total}</span>
            <span className="grow">
              {r.characterName}: {r.label}
              <br />
              <span className="breakdown small">{r.breakdown}</span>
            </span>
          </li>
        ))}
      </ul>
      <button className="btn" style={{ marginTop: 16 }} onClick={() => void table.leave().then(onLeft)}>
        Leave the game
      </button>
    </>
  );
}

export function PartyDrawer({ onClose }: { onClose: () => void }) {
  const table = useTable();
  return (
    <Drawer title={table.invite?.campaign ?? "The game"} onClose={onClose}>
      <PartyPanel onLeft={onClose} />
    </Drawer>
  );
}

export function CombatBanner({ sheet, onRollInitiative, onOpen }: { sheet: DerivedSheet; onRollInitiative: () => void; onOpen: () => void }) {
  const table = useTable();
  const combat = table.combat!;
  const mine = combat.order.find((c) => c.memberId === table.memberId);
  const yourTurn = mine && combat.turnId === mine.id;
  // A creature the DM handed this player (a familiar, a summoned creature): its turn is theirs to play.
  const acting = table.map?.activeTokenId ? table.map.tokens.find((t) => t.id === table.map!.activeTokenId) : undefined;
  const theirCreature = !yourTurn && acting && acting.memberId === null && acting.controller === table.memberId ? acting : null;
  if (mine && mine.initiative === null) {
    return (
      <div className="notice notice-todo combat-banner" role="status">
        <span>Combat has started. Roll initiative ({formatModifier(sheet.initiative.value)}).</span>
        <button className="btn btn-primary" onClick={onRollInitiative}>
          Roll initiative
        </button>
      </div>
    );
  }
  return (
    <button className={yourTurn || theirCreature ? "notice combat-banner your-turn" : "notice combat-banner"} style={{ width: "100%", textAlign: "left", border: 0 }} onClick={onOpen} aria-live="polite">
      {yourTurn ? `Your turn. Round ${combat.round}.` : theirCreature ? `${theirCreature.name}'s turn: you move it. Round ${combat.round}.` : `Round ${combat.round}. ${combat.order.find((c) => c.id === combat.turnId)?.name ?? "Waiting for the next turn"}${combat.order.some((c) => c.id === combat.turnId) ? " is acting." : "."}`}
    </button>
  );
}

const JOURNAL_GROUPS = [
  ["quest", "Quests"],
  ["place", "Places"],
  ["person", "People"],
  ["faction", "Factions"],
  ["lore", "Lore"],
] as const;

/** What the party has learned of the DM's world. */
export function JournalPanel() {
  const table = useTable();
  const [open, setOpen] = useState<string | null>(null);
  // Coming back to the list, focus returns to the entry you were reading.
  const [from, setFrom] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open && from) list.current?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(from)}"]`)?.focus();
  }, [open, from]);
  const current = table.world.find((e) => e.id === open) ?? null;
  if (current)
    return (
      <JournalPage
        entry={current}
        onOpen={(id) => {
          if (!id) setFrom(open);
          setOpen(id);
        }}
      />
    );
  return (
    <div ref={list}>
      <p className="muted small" style={{ marginTop: 0 }}>
        What your DM has shared about the world of {table.invite?.campaign ?? "this game"}.
      </p>
      {JOURNAL_GROUPS.map(([kind, heading]) => {
        const entries = table.world.filter((e) => e.kind === kind);
        if (!entries.length) return null;
        return (
          <section key={kind} aria-label={heading} className="world-group">
            <h3>{heading}</h3>
            <ul>
              {entries.map((e) => (
                <li key={e.id}>
                  <button className="world-item" data-entry={e.id} onClick={() => setOpen(e.id)}>
                    {e.title}
                    {e.questStatus && e.questStatus !== "active" && <span className="muted small">{e.questStatus === "done" ? ", done" : ", failed"}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** One journal entry as a page: where it is, its picture, what's known, and links to what the party also knows. */
function JournalPage({ entry, onOpen }: { entry: PublicWorldEntry; onOpen: (id: string | null) => void }) {
  const table = useTable();
  const world = table.world;
  const path = trail(world, entry.id);
  const inside = world.filter((e) => e.parentId === entry.id);
  const mentioned = mentionsOf(world, entry.id, (e) => e.paragraphs);
  // Following a link replaces the page: focus moves to the new page's title instead of being lost.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), [entry.id]);
  const go = (id: string, name: string, key?: string) => (
    <button key={key} type="button" className="wiki-link" onClick={() => onOpen(id)}>
      {name}
    </button>
  );
  // Links to entries the party hasn't learned about stay plain text.
  const link: WikiLink = (name, key) => {
    const target = findByTitle(world, name);
    return target ? go(target.id, name, key) : null;
  };
  return (
    <article className="entry-page journal-page" aria-label={entry.title}>
      <button className="btn btn-quiet" onClick={() => onOpen(null)}>
        All entries
      </button>
      {path.length > 0 && (
        <p className="entry-trail">
          In{" "}
          {path.map((p, i) => (
            <span key={p.id}>
              {i > 0 && <span aria-hidden="true"> / </span>}
              {go(p.id, p.title)}
            </span>
          ))}
        </p>
      )}
      {entry.imageId && table.pictures[entry.imageId] && <img className="handout-image entry-hero" src={table.pictures[entry.imageId]} alt={entry.title} />}
      <h3 className="journal-title" ref={title} tabIndex={-1}>
        {entry.title}
      </h3>
      {entry.questStatus && <p className="muted small">Quest, {entry.questStatus === "active" ? "active" : entry.questStatus === "done" ? "done" : "failed"}</p>}
      {entry.paragraphs.length ? entry.paragraphs.map((p, i) => <Markdown key={i} text={p} link={link} />) : <p className="muted small">Nothing more is known yet.</p>}
      {inside.length > 0 && (
        <>
          <h4>In {entry.title}</h4>
          <p className="row" style={{ gap: 8 }}>
            {inside.map((e) => (
              <span key={e.id}>{go(e.id, e.title)}</span>
            ))}
          </p>
        </>
      )}
      {mentioned.length > 0 && (
        <>
          <h4>Mentioned in</h4>
          <p className="row" style={{ gap: 8 }}>
            {mentioned.map((e) => (
              <span key={e.id}>{go(e.id, e.title)}</span>
            ))}
          </p>
        </>
      )}
    </article>
  );
}

export function JournalDrawer({ onClose }: { onClose: () => void }) {
  return (
    <Drawer title="Journal" onClose={onClose}>
      <JournalPanel />
    </Drawer>
  );
}

/**
 * The DM's sound, from the player's side: shown only while the DM sends it. Nothing plays until the player taps,
 * which is also what browsers ask for before a page may play sound. The choice and volume stay on this device.
 */
/**
 * The DM's sound for a remote player: tap to hear, then mute and volume. `compact` is the one-word version for the
 * table bar on a phone held sideways, where the full control sits in the folded panel.
 */
export function DmSoundControl({ compact = false }: { compact?: boolean }) {
  const { dmSound } = useTable();
  if (!dmSound.live) return null;
  if (compact)
    return dmSound.hearing ? (
      <button className="chip" aria-label="Mute: mute the DM's sound" onClick={dmSound.mute}>
        <SpeakerOffIcon width={18} height={18} aria-hidden="true" />
        Mute
      </button>
    ) : (
      <button className="chip chip-sound" aria-label="Sound: tap to hear the DM's sound" onClick={dmSound.hear}>
        <SpeakerIcon width={18} height={18} aria-hidden="true" />
        Sound
      </button>
    );
  return (
    <div className="dm-sound" role="group" aria-label="The DM's sound">
      {dmSound.hearing ? (
        <>
          <button className="chip" onClick={dmSound.mute}>
            <SpeakerOffIcon width={18} height={18} aria-hidden="true" />
            Mute the DM's sound
          </button>
          <input
            className="dm-sound-volume"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={dmSound.volume}
            aria-label="Volume of the DM's sound"
            onChange={(e) => dmSound.setVolume(Number(e.target.value))}
          />
        </>
      ) : (
        <button className="chip chip-sound" onClick={dmSound.hear}>
          <SpeakerIcon width={18} height={18} aria-hidden="true" />
          Tap to hear the DM's sound
        </button>
      )}
    </div>
  );
}

/** The table chat and the table's rolls, for a player. */
const MACROS_KEY = "mimicbox:chat-macros";
function readMacros(): ChatMacro[] {
  try {
    const raw = JSON.parse(localStorage.getItem(MACROS_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.map(parseMacro).filter((m): m is ChatMacro => m !== null) : [];
  } catch {
    return [];
  }
}

export function ChatPanel() {
  const table = useTable();
  // A player's macros are theirs, kept on this device for every game.
  const [macros, setMacros] = useState<ChatMacro[]>(readMacros);
  const me = table.party.find((m) => m.userId === table.memberId);
  const people = table.party.filter((m) => m.userId !== table.memberId && m.character).map((m) => ({ id: m.userId, label: m.character!.name, names: [m.character!.name, m.playerName] }));
  return (
    <ChatBox
      lines={table.chat}
      rolls={table.rolls}
      people={people}
      dmSide={false}
      macros={macros}
      onMacros={(list) => {
        setMacros(list);
        try {
          localStorage.setItem(MACROS_KEY, JSON.stringify(list));
        } catch {
          /* Private browsing can refuse storage: the macros last until the page closes. */
        }
      }}
      macroNote="Your macros are kept on this device, for every game."
      onSay={(l) => table.say(l.text, l.to, l.emote ?? false)}
      onRoll={(expression, label, secret) => {
        try {
          const result = roll(expression);
          const flag = result.naturalD20 === 20 ? "crit" : result.naturalD20 === 1 ? "fumble" : undefined;
          table.shareRoll({ characterName: me?.character?.name ?? me?.playerName ?? "Player", label: label || expression, expression, total: result.total, breakdown: describeRoll(result), ...(flag ? { flag } : {}) }, secret ? "dm" : "everyone");
          return null;
        } catch (e) {
          return e instanceof DiceSyntaxError ? e.message : "That isn't a dice roll.";
        }
      }}
    />
  );
}

/** The table's lines and veils, and the X-card: a player taps it and the DM is told someone did, never who. */
export function SafetyPanel() {
  const table = useTable();
  const [tapped, setTapped] = useState(false);
  const s = table.safety;
  if (!s || (!s.lines && !s.veils && !s.xcard)) return null;
  return (
    <section className="section" aria-label="Safety">
      <h2>Safety</h2>
      {s.lines && (
        <p>
          <b>Lines, never in the game:</b> {s.lines}
        </p>
      )}
      {s.veils && (
        <p>
          <b>Veils, off screen:</b> {s.veils}
        </p>
      )}
      {s.xcard && (
        <>
          <button
            className="btn"
            onClick={() => {
              table.xcard();
              setTapped(true);
            }}
          >
            Tap the X-card
          </button>
          <p className="muted small" role="status">
            {tapped ? "Done. The DM is told someone tapped it, not who, and will change course." : "If something in the game isn't okay for you, tap it. Nobody is told it was you, and you don't need to say why."}
          </p>
        </>
      )}
    </section>
  );
}
