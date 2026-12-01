/**
 * The DM's random tables and decks (chat.ts), in Play's Chat tab: roll on one and the result goes into the chat, for
 * everyone or the DM's side only. A deck draws without repeats until it's shuffled.
 */
import { TABLE_ENTRIES_MAX, TABLE_ENTRY_MAX, TABLES_MAX, MACRO_NAME_MAX, rollOnTable, setRandomTables, shuffleTable, type RandomTable } from "@mimicbox/table";
import { newId } from "@mimicbox/ruleset-dnd5e";
import { useState } from "react";
import type { StudioCampaign } from "./store";

type Update = (fn: (c: StudioCampaign) => StudioCampaign) => void;

/** A fair number in [0, 1), from the browser's random source. */
const fair = () => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;

export function RandomTables({ campaign, update }: { campaign: StudioCampaign; update: Update }) {
  const tables = campaign.randomTables ?? [];
  const [editing, setEditing] = useState<{ t: RandomTable; text: string } | null>(null);
  const save = (list: RandomTable[]) => update((c) => ({ ...c, ...setRandomTables(c, list) }));
  const roll = (id: string, secret: boolean) =>
    update((c) => {
      const r = rollOnTable(c, id, fair(), secret, newId);
      return r ? (r.campaign as StudioCampaign) : c;
    });
  return (
    <section className="section" aria-label="Random tables">
      <h2>Random tables</h2>
      {tables.length === 0 && !editing && <p className="muted small">Random encounters, weather, loot, or a deck of cards: roll and the result goes into the chat.</p>}
      <ul className="rows">
        {tables.map((t) => {
          const left = t.noRepeats ? t.entries.length - (t.drawn?.length ?? 0) : null;
          return (
            <li key={t.id} className="resource">
              <div className="spread">
                <span>
                  <b>{t.name}</b>
                  <span className="muted small">
                    {" "}
                    {t.noRepeats ? `${left} of ${t.entries.length} left` : `${t.entries.length} entries`}
                  </span>
                </span>
                <button type="button" className="btn btn-quiet" aria-label={`Change ${t.name}`} onClick={() => setEditing({ t, text: t.entries.join("\n") })}>
                  Change
                </button>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button type="button" className="btn" aria-label={`${t.noRepeats ? "Draw from" : "Roll on"} ${t.name}`} disabled={left === 0} onClick={() => roll(t.id, false)}>
                  {t.noRepeats ? "Draw" : "Roll"}
                </button>
                <button type="button" className="btn" aria-label={`${t.noRepeats ? "Draw from" : "Roll on"} ${t.name} in secret`} disabled={left === 0} onClick={() => roll(t.id, true)}>
                  In secret
                </button>
                {t.noRepeats && (t.drawn?.length ?? 0) > 0 && (
                  <button type="button" className="btn btn-quiet" aria-label={`Shuffle ${t.name}`} onClick={() => update((c) => ({ ...c, ...shuffleTable(c, t.id) }))}>
                    Shuffle
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {editing ? (
        <form
          className="chat-macro-form"
          aria-label="Random table"
          onSubmit={(e) => {
            e.preventDefault();
            const entries = editing.text.split("\n").map((x) => x.trim()).filter(Boolean);
            if (!editing.t.name.trim() || !entries.length) return;
            // Changing the entries puts a deck's cards back.
            const t: RandomTable = { ...editing.t, entries, ...(editing.t.noRepeats ? { noRepeats: true, drawn: [] } : {}) };
            save(tables.some((x) => x.id === t.id) ? tables.map((x) => (x.id === t.id ? t : x)) : [...tables, t]);
            setEditing(null);
          }}
        >
          <label className="field">
            <span>Table name</span>
            <input className="input" value={editing.t.name} maxLength={MACRO_NAME_MAX} onChange={(e) => setEditing({ ...editing, t: { ...editing.t, name: e.target.value } })} placeholder="Road encounters" />
          </label>
          <label className="field">
            <span>Entries, one per line (up to {TABLE_ENTRIES_MAX})</span>
            <textarea className="input" rows={5} maxLength={TABLE_ENTRIES_MAX * (TABLE_ENTRY_MAX + 1)} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} placeholder={"A merchant's cart, one wheel broken\nWolves, watching from the ridge\nRain. Nothing else."} />
          </label>
          <label className="row" style={{ alignItems: "center", gap: 8, minHeight: 44 }}>
            <input
              type="checkbox"
              checked={Boolean(editing.t.noRepeats)}
              onChange={(e) => {
                const { noRepeats: _n, drawn: _d, ...rest } = editing.t;
                setEditing({ ...editing, t: e.target.checked ? { ...rest, noRepeats: true, drawn: [] } : rest });
              }}
            />
            <span>Draw like cards: nothing comes up twice until it's shuffled</span>
          </label>
          <div className="row">
            <button className="btn btn-primary" disabled={!editing.t.name.trim() || !editing.text.trim()}>
              Save table
            </button>
            <button type="button" className="btn" onClick={() => setEditing(null)}>
              Cancel
            </button>
            {tables.some((x) => x.id === editing.t.id) && (
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  save(tables.filter((x) => x.id !== editing.t.id));
                  setEditing(null);
                }}
              >
                Delete table
              </button>
            )}
          </div>
        </form>
      ) : (
        tables.length < TABLES_MAX && (
          <button type="button" className="btn" onClick={() => setEditing({ t: { id: newId(), name: "", entries: [] }, text: "" })}>
            New random table
          </button>
        )
      )}
    </section>
  );
}
