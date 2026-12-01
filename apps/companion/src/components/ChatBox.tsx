/**
 * The table chat with the rolls beside it, and the box to type in (chat.ts): for players, the DM and co-DMs.
 *
 * Typed lines are read by parseChatCommand: plain words go to whoever "To" names, /r rolls (and /gr rolls for the DM's
 * side only), /w whispers to someone by name, /em is an action and, for the DM's side, /desc narrates. Whispers say
 * plainly that the DM reads them too.
 */
import { CHAT_AS_MAX, CHAT_TEXT_MAX, MACRO_NAME_MAX, MACRO_TEXT_MAX, MACROS_MAX, macroLines, parseChatCommand, saveMacro, whisperTarget, type ChatMacro, type PublicChatLine, type SharedRoll } from "@mimicbox/table";
import { newId } from "@mimicbox/ruleset-dnd5e";
import { useEffect, useMemo, useRef, useState } from "react";

export interface ChatPerson {
  /** A member id. */
  id: string;
  /** Shown in "To". */
  label: string;
  /** Names a whisper may use: the character's and the player's. */
  names: string[];
}

export interface ChatSay {
  text: string;
  /** Null for everyone; otherwise the players it's whispered to (none: the DM's side alone). */
  to: string[] | null;
  as?: string | null;
  emote?: boolean;
  desc?: boolean;
}

type Line = PublicChatLine & { realName?: string };

const time = (at: string) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function ChatBox({
  lines,
  rolls,
  people,
  dmSide,
  npcNames = [],
  onSay,
  onRoll,
  secretLabel = "Only you",
  macros = [],
  onMacros,
  macroNote,
}: {
  lines: Line[];
  rolls: SharedRoll[];
  /** Who can be whispered to: the players (not this viewer). */
  people: ChatPerson[];
  /** The DM or a co-DM: speak as someone, narrate, and roll in secret. */
  dmSide: boolean;
  /** Names offered for "Speak as": the creatures and people of the campaign. */
  npcNames?: string[];
  onSay: (line: ChatSay) => void;
  /** Rolls the dice; returns what went wrong, if anything. `secret`: the DM's side only, or for a player, the DM only. */
  onRoll: (dice: string, label: string, secret: boolean) => string | null;
  secretLabel?: string;
  /** Lines and commands run in order with one tap. */
  macros?: ChatMacro[];
  /** Saves the list after an edit; without it, macros can be run but not changed. */
  onMacros?: (list: ChatMacro[]) => void;
  /** Where the macros are kept, said under them. */
  macroNote?: string;
}) {
  const [text, setText] = useState("");
  // "all", "dm", or a member id.
  const [to, setTo] = useState("all");
  const [as, setAs] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const feed = useMemo(() => {
    const items = [...lines.map((l) => ({ at: l.at, line: l, roll: null as SharedRoll | null })), ...rolls.map((r) => ({ at: r.at, line: null as Line | null, roll: r }))];
    return items.sort((a, b) => a.at.localeCompare(b.at)).slice(-120);
  }, [lines, rolls]);
  const list = useRef<HTMLOListElement>(null);
  // The newest line in view as it arrives, unless the reader has scrolled up to read.
  const pinned = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [feed.length]);
  const toTarget = (): string[] | null => (to === "all" ? null : to === "dm" ? [] : [to]);

  /** Runs one typed line or macro line; returns what went wrong, if anything. */
  function run(input: string): string | null {
    const cmd = parseChatCommand(input);
    if (cmd.kind === "error") return cmd.message;
    if (cmd.kind === "roll") return onRoll(cmd.dice, cmd.label, cmd.secret);
    if (cmd.kind === "whisper") {
      const who = whisperTarget(cmd.name, people);
      if (!who) return `Nobody here is called ${cmd.name}. Use a character's or a player's name.`;
      onSay({ text: cmd.text, to: [who.id], ...(dmSide && as.trim() ? { as: as.trim() } : {}) });
    } else if (cmd.kind === "desc") {
      if (!dmSide) return "Only the DM can describe a scene with /desc.";
      onSay({ text: cmd.text, to: toTarget(), desc: true });
    } else onSay({ text: cmd.text, to: toTarget(), emote: cmd.kind === "emote", ...(dmSide && as.trim() ? { as: as.trim() } : {}) });
    return null;
  }
  function send() {
    const wrong = run(text);
    setProblem(wrong);
    if (!wrong) setText("");
  }
  function runMacro(m: ChatMacro) {
    setProblem(null);
    for (const line of macroLines(m.text)) {
      const wrong = run(line);
      if (wrong) return setProblem(`${m.name} stopped at "${line}": ${wrong}`);
    }
  }
  const [editing, setEditing] = useState<ChatMacro | null>(null);

  return (
    <section className="section chat" aria-label="Chat">
      <h2>Chat</h2>
      <ol
        className="history chat-feed"
        aria-label="Chat and rolls"
        ref={list}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {feed.length === 0 && <li className="muted">Nothing yet. Say hello, or roll with /r 1d20.</li>}
        {feed.map(({ line: l, roll: r }) =>
          r ? (
            <li key={`r${r.id}`}>
              <span className={`t ${r.flag ?? ""}`}>{r.total}</span>
              <span className="grow">
                {r.characterName === "DM" ? "DM" : `${r.characterName} (${r.by})`}: {r.label}
                {r.visibility === "dm" && <span className="chip chat-tag">{r.sentPrivately ? "Sent privately" : secretLabel}</span>}
                <br />
                <span className="breakdown small">{r.breakdown}</span>
              </span>
              <span className="muted small">{time(r.at)}</span>
            </li>
          ) : (
            l && (
              <li key={`c${l.id}`} className={`chat-line${l.whisper ? " whisper" : ""}${l.desc ? " desc" : ""}`}>
                <span className="grow">
                  {l.whisper && <span className="chat-to">To {l.whisper.join(", ")}: </span>}
                  {l.desc ? (
                    <em>{l.text}</em>
                  ) : l.emote ? (
                    <em>
                      {l.name} {l.text}
                    </em>
                  ) : (
                    <>
                      <b>{l.name}</b>
                      {l.realName && <span className="muted small"> ({l.realName})</span>}: {l.text}
                    </>
                  )}
                </span>
                <span className="muted small">{time(l.at)}</span>
              </li>
            )
          ),
        )}
      </ol>
      {(macros.length > 0 || onMacros) && (
        <div className="chat-macros" role="group" aria-label="Macros">
          {macros.map((m) => (
            <button key={m.id} type="button" className="chip" title={m.text} onClick={() => runMacro(m)}>
              {m.name}
            </button>
          ))}
          {onMacros && macros.length < MACROS_MAX && (
            <button type="button" className="chip chip-quiet" onClick={() => setEditing({ id: newId(), name: "", text: "" })}>
              New macro
            </button>
          )}
        </div>
      )}
      {onMacros && macros.length > 0 && !editing && (
        <details className="chat-macro-list">
          <summary>Change macros</summary>
          <ul className="rows">
            {macros.map((m) => (
              <li key={m.id} className="spread">
                <span>{m.name}</span>
                <span className="row" style={{ gap: 4 }}>
                  <button type="button" className="btn btn-quiet small" aria-label={`Change ${m.name}`} onClick={() => setEditing(m)}>
                    Change
                  </button>
                  <button type="button" className="btn btn-quiet small" aria-label={`Delete ${m.name}`} onClick={() => onMacros(macros.filter((x) => x.id !== m.id))}>
                    Delete
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {macroNote && <p className="muted small">{macroNote}</p>}
        </details>
      )}
      {editing && onMacros && (
        <form
          className="chat-macro-form"
          aria-label="Macro"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editing.name.trim() || !macroLines(editing.text).length) return;
            onMacros(saveMacro(macros, editing));
            setEditing(null);
          }}
        >
          <label className="field">
            <span>Macro name</span>
            <input className="input" value={editing.name} maxLength={MACRO_NAME_MAX} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Longsword" />
          </label>
          <label className="field">
            <span>Lines to run, one per line</span>
            <textarea className="input" rows={3} value={editing.text} maxLength={MACRO_TEXT_MAX} onChange={(e) => setEditing({ ...editing, text: e.target.value })} placeholder={"/r 1d20+5 Longsword attack\n/r 1d8+3 Slashing damage"} />
          </label>
          <div className="row">
            <button className="btn btn-primary" disabled={!editing.name.trim() || !macroLines(editing.text).length}>
              Save macro
            </button>
            <button type="button" className="btn" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <form
        className="chat-compose"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <div className="row" style={{ gap: 8 }}>
          <label className="field" style={{ flex: "1 1 140px" }}>
            <span>To</span>
            <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="all">Everyone</option>
              <option value="dm">{dmSide ? "The DM's side only" : "The DM only"}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {dmSide && (
            <label className="field" style={{ flex: "1 1 140px" }}>
              <span>Speak as</span>
              <input className="input" list="chat-as-names" value={as} maxLength={CHAT_AS_MAX} onChange={(e) => setAs(e.target.value)} placeholder="Yourself" />
              <datalist id="chat-as-names">
                {npcNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </label>
          )}
        </div>
        <div className="row" style={{ gap: 8, alignItems: "end", flexWrap: "nowrap" }}>
          <label className="field" style={{ flex: 1, minWidth: 0 }}>
            <span>Message</span>
            <input
              className="input"
              value={text}
              maxLength={CHAT_TEXT_MAX + 40}
              onChange={(e) => {
                setText(e.target.value);
                setProblem(null);
              }}
              placeholder="Say something, or /r 1d20+5"
            />
          </label>
          <button className="btn btn-primary" disabled={!text.trim()}>
            Send
          </button>
        </div>
        {problem && <p className="notice small">{problem}</p>}
        <p className="muted small" style={{ margin: 0 }}>
          {to !== "all" ? "A whisper reaches who you choose and the DM's side, nobody else. " : ""}
          /r rolls dice, {dmSide ? "/gr rolls in secret, " : "/gr rolls for the DM only, "}/w whispers, /em is an action{dmSide ? ", /desc describes the scene" : ""}.
        </p>
      </form>
    </section>
  );
}
