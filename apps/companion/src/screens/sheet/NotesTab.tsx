import { MULTICLASS_GAINS, classOptionRule, derive, exportCharacter, findClass, levelUp, multiclassBlocker, type Character } from "@mimicbox/ruleset-dnd5e";
import { useState } from "react";
import { go } from "../../App";
import { ClassOptionsEditor, PendingChoices, SubclassEditor } from "../../components/editors";
import { BonusForm, FeatureForm, SpeciesForm, SubclassForm, describeBonus } from "../../components/homebrew";
import { Markdown } from "../../lib/markdown";
import { content, useApp } from "../../lib/state";
import { PortraitButton } from "../VaultScreen";
import { Drawer, type SheetProps } from "../SheetScreen";
import { DICE_CREDIT } from "../../dice3d/credit";

const NOTE_FIELDS: { key: keyof Character["notes"]; label: string }[] = [
  { key: "personality", label: "Personality, ideals and bonds" },
  { key: "appearance", label: "Appearance" },
  { key: "backstory", label: "Backstory" },
  { key: "other", label: "Other notes" },
];

/**
 * Features and notes. On a phone it is one tab ("all"); side by side on a tablet or desktop it is two sections, so the
 * longest part of the sheet doesn't make one column far taller than the rest: "progress" (To do, level, features and
 * homebrew) and "journal" (the player's notes and the character's details).
 */
export function NotesTab({ character, sheet, update, onHistory, part = "all" }: SheetProps & { onHistory: () => void; part?: "all" | "progress" | "journal" }) {
  const { vault, refresh, toast } = useApp();
  const [levelling, setLevelling] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingOptions, setEditingOptions] = useState<number | null>(null);
  const [featureForm, setFeatureForm] = useState<{ id: string | null } | null>(null);
  const [bonusForm, setBonusForm] = useState<{ id: string | null } | null>(null);
  const [subclassForm, setSubclassForm] = useState<string | null>(null);
  const [speciesForm, setSpeciesForm] = useState<string | null>(null);
  const [changingSubclass, setChangingSubclass] = useState<number | null>(null);
  const hb = character.homebrew ?? { features: [], attacks: [], bonuses: [] };
  const entry = character.build.classes[0]!;
  const optionClasses = character.build.classes
    .map((e, i) => ({ i, rule: classOptionRule(e.id, e.level, findClass(content, e.id).progression[e.level - 1]?.columns ?? {}) }))
    .filter((x): x is { i: number; rule: NonNullable<typeof x.rule> } => Boolean(x.rule && x.rule.count > 0));

  function download() {
    const file = exportCharacter(character, content);
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${character.name.replace(/[^\w -]+/g, "").trim() || "character"}.mimicbox-character`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast("Character file saved");
  }

  const groups = new Map<string, typeof sheet.features>();
  for (const f of sheet.features) groups.set(f.source, [...(groups.get(f.source) ?? []), f]);

  return (
    <>
      {part !== "journal" && (
        <>
          {sheet.pending.length > 0 && (
            <section className="section panel" id="todo" style={{ scrollMarginTop: 180 }}>
              <h2>To do</h2>
              <ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {sheet.pending.map((p, i) => (
                  <li key={i}>{p.message}</li>
                ))}
              </ul>
              <PendingChoices character={character} sheet={sheet} update={(fn) => update(fn)} />
              {sheet.pending.some((p) => p.kind === "cantrips" || p.kind === "prepared") && <p className="muted small">Choose spells under Spells.</p>}
            </section>
          )}
          {sheet.warnings.length > 0 && (
            <section className="section stack">
              {sheet.warnings.map((w, i) => (
                <p key={i} className="notice">
                  {w}
                </p>
              ))}
            </section>
          )}

          <section className="section">
            <div className="spread">
              <h2>Level {sheet.level}</h2>
              <button className="btn btn-primary" disabled={sheet.level >= 20} onClick={() => setLevelling(true)}>
                Level up
              </button>
            </div>
            {character.build.classes.map((e, i) =>
              e.level >= 3 && e.subclass ? (
                <button key={`sub-${e.id}`} className="btn" style={{ marginTop: 10, marginRight: 8 }} onClick={() => setChangingSubclass(i)}>
                  Change {findClass(content, e.id).name} subclass
                </button>
              ) : null,
            )}
            {optionClasses.map((x) => (
              <button key={x.i} className="btn" style={{ marginTop: 10, marginRight: 8 }} onClick={() => setEditingOptions(x.i)}>
                Change {x.rule.label}
              </button>
            ))}
          </section>
          {changingSubclass !== null && (
            <Drawer title="Subclass" onClose={() => setChangingSubclass(null)}>
              <SubclassEditor character={character} sheet={sheet} update={update} index={changingSubclass} />
            </Drawer>
          )}
          {editingOptions !== null && (
            <Drawer title={optionClasses.find((x) => x.i === editingOptions)?.rule.label ?? "Options"} onClose={() => setEditingOptions(null)}>
              <ClassOptionsEditor character={character} sheet={sheet} update={update} index={editingOptions} />
            </Drawer>
          )}

          <section className="section">
            <h2>Features and traits</h2>
            {[...groups.entries()].map(([source, list]) => (
              <div key={source} style={{ marginTop: 12 }}>
                <h3 className="muted" style={{ fontSize: "var(--t-md)", marginBottom: 6 }}>
                  {source}
                </h3>
                {list.map((f, i) => (
                  <details key={`${f.name}-${i}`} className="feature">
                    <summary>
                      <span className="grow">{f.name}</span>
                      {f.level !== null && <span className="muted small">Level {f.level}</span>}
                    </summary>
                    <Markdown text={f.text} />
                  </details>
                ))}
              </div>
            ))}
          </section>

          <section className="section">
            <h2>Homebrew</h2>
            <p className="muted small" style={{ margin: "4px 0 10px" }}>
              Your own features, magic items and bonuses. Bonuses are added to the numbers they change, and each number still explains where it comes from.
            </p>
            {hb.features.length + hb.bonuses.length + (hb.subclasses?.length ?? 0) + (hb.species?.length ?? 0) > 0 && (
              <ul className="rows" aria-label="Your homebrew">
                {hb.features.map((f) => (
                  <li key={f.id} className="resource spread">
                    <span>
                      <strong>{f.name}</strong>
                      <br />
                      <span className="muted small">
                        {f.kind}
                        {f.uses ? `, ${f.uses.max} use${f.uses.max === 1 ? "" : "s"} per ${f.uses.reset === "long" ? "Long Rest" : "Short or Long Rest"}` : ""}
                      </span>
                    </span>
                    <button className="btn btn-quiet" aria-label={`Edit ${f.name}`} onClick={() => setFeatureForm({ id: f.id })}>
                      Edit
                    </button>
                  </li>
                ))}
                {(hb.subclasses ?? []).map((sc) => (
                  <li key={sc.id} className="resource spread">
                    <span>
                      <strong>{sc.name}</strong>
                      <br />
                      <span className="muted small">
                        {findClass(content, sc.classId).name} subclass, {sc.features.length} feature{sc.features.length === 1 ? "" : "s"}
                      </span>
                    </span>
                    <button className="btn btn-quiet" aria-label={`Edit ${sc.name}`} onClick={() => setSubclassForm(sc.id)}>
                      Edit
                    </button>
                  </li>
                ))}
                {(hb.species ?? []).map((sp) => (
                  <li key={sp.id} className="resource spread">
                    <span>
                      <strong>{sp.name}</strong>
                      <br />
                      <span className="muted small">
                        Species{sp.id === character.build.species.id ? ", yours" : ""}, {sp.traits.length} trait{sp.traits.length === 1 ? "" : "s"}
                      </span>
                    </span>
                    <button className="btn btn-quiet" aria-label={`Edit ${sp.name}`} onClick={() => setSpeciesForm(sp.id)}>
                      Edit
                    </button>
                  </li>
                ))}
                {hb.bonuses.map((b) => (
                  <li key={b.id} className="resource spread">
                    <span>
                      <strong>{b.label}</strong>
                      <br />
                      <span className="muted small">{describeBonus(b, character)}</span>
                    </span>
                    <button className="btn btn-quiet" aria-label={`Edit ${b.label}`} onClick={() => setBonusForm({ id: b.id })}>
                      Edit
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn" onClick={() => setFeatureForm({ id: null })}>
                Add a feature
              </button>
              <button className="btn" onClick={() => setBonusForm({ id: null })}>
                Add a bonus
              </button>
            </div>
            <p className="muted small" style={{ marginTop: 8 }}>
              Add your own attacks under Actions.
            </p>
          </section>
          {featureForm && <FeatureForm feature={hb.features.find((f) => f.id === featureForm.id) ?? null} update={update} onClose={() => setFeatureForm(null)} />}
          {subclassForm &&
            (() => {
              const sc = hb.subclasses?.find((x) => x.id === subclassForm);
              return sc ? <SubclassForm subclass={sc} classId={sc.classId} className={findClass(content, sc.classId).name} update={update} onClose={() => setSubclassForm(null)} /> : null;
            })()}
          {speciesForm &&
            (() => {
              const sp = hb.species?.find((x) => x.id === speciesForm);
              return sp ? <SpeciesForm species={sp} inUse={sp.id === character.build.species.id} update={update} onClose={() => setSpeciesForm(null)} /> : null;
            })()}
          {bonusForm && <BonusForm bonus={hb.bonuses.find((b) => b.id === bonusForm.id) ?? null} character={character} update={update} onClose={() => setBonusForm(null)} />}

          {levelling && (
            <LevelUpDrawer
              character={character}
              onClose={() => setLevelling(false)}
              onConfirm={(chosen, roll) => {
                const next = levelUp(character, content, { classId: chosen, hitPointRoll: roll });
                const open = derive(next, content).pending.length;
                update(next);
                setLevelling(false);
                toast(open ? `Level ${sheet.level + 1}. You have new choices under To do.` : `Level ${sheet.level + 1}.`);
              }}
            />
          )}
        </>
      )}
      {part !== "progress" && (
        <>
          <section className="section stack">
            <h2>Notes</h2>
            {NOTE_FIELDS.map((f) => (
              <label key={f.key} className="field">
                <span>{f.label}</span>
                <textarea
                  className="input"
                  value={character.notes[f.key]}
                  onChange={(e) => update((c) => ({ ...c, updatedAt: new Date().toISOString(), notes: { ...c.notes, [f.key]: e.target.value } }))}
                />
              </label>
            ))}
          </section>

          <section className="section stack">
            <h2>Character</h2>
            <label className="field">
              <span>Name</span>
              <input className="input" value={character.name} onChange={(e) => update((c) => ({ ...c, updatedAt: new Date().toISOString(), name: e.target.value }))} />
            </label>
            <label className="field">
              <span>Languages</span>
              <input
                className="input"
                value={character.build.languages}
                onChange={(e) => update((c) => ({ ...c, updatedAt: new Date().toISOString(), build: { ...c.build, languages: e.target.value } }))}
              />
            </label>
            <label className="field">
              <span>Tool proficiencies you chose</span>
              <input
                className="input"
                placeholder="For example: Lute, Dice set"
                value={character.build.toolNotes}
                onChange={(e) => update((c) => ({ ...c, updatedAt: new Date().toISOString(), build: { ...c.build, toolNotes: e.target.value } }))}
              />
            </label>
            <div className="row">
              <PortraitButton has={!!character.portrait} onPortrait={(portrait) => update((c) => ({ ...c, updatedAt: new Date().toISOString(), portrait }))} />
              <button className="btn" onClick={download}>
                Export character file
              </button>
              <button className="btn" onClick={onHistory}>
                Roll history
              </button>
              <button className="btn btn-danger" onClick={() => setConfirmDelete(true)}>
                Delete character
              </button>
            </div>
            <p className="muted small">
              An exported file is a full copy you can keep anywhere, import on another device, or bring to a game later.
            </p>
          </section>

          <p className="footer-note">{content.pack.attribution}</p>
          <p className="footer-note">{DICE_CREDIT}</p>

          {confirmDelete && (
            <Drawer title={`Delete ${character.name}?`} onClose={() => setConfirmDelete(false)}>
              <p>The character moves to Deleted characters in your vault, where you can restore it.</p>
              <button
                className="btn btn-danger"
                onClick={async () => {
                  await vault?.remove(character.id);
                  await refresh();
                  toast(`Deleted ${character.name}`);
                  go({ name: "vault" });
                }}
              >
                Delete character
              </button>
            </Drawer>
          )}
        </>
      )}
    </>
  );
}

function LevelUpDrawer({ character, onClose, onConfirm }: { character: Character; onClose: () => void; onConfirm: (classId: string, roll: number | null) => void }) {
  const total = character.build.classes.reduce((t, e) => t + e.level, 0);
  const [classId, setClassId] = useState(character.build.classes[0]!.id);
  const [adding, setAdding] = useState(false);
  const entry = character.build.classes.find((e) => e.id === classId);
  const cls = findClass(content, classId);
  const next = (entry?.level ?? 0) + 1;
  const row = cls.progression[next - 1]!;
  const [mode, setMode] = useState<"average" | "roll">("average");
  const [rolled, setRolled] = useState("");
  const rollValue = Math.floor(Number(rolled));
  const valid = mode === "average" || (rollValue >= 1 && rollValue <= cls.hitDie);
  const others = content.classes.filter((c) => !character.build.classes.some((e) => e.id === c.id));
  return (
    <Drawer title={`Level ${total + 1}`} onClose={onClose} wide>
      <div className="levelup">
      <div className="levelup-class">
      <h3>Class</h3>
      <div className="row" role="group" aria-label="Class to level" style={{ marginTop: 8 }}>
        {character.build.classes.map((e) => (
          <button
            key={e.id}
            className="chip"
            aria-pressed={classId === e.id}
            onClick={() => {
              setClassId(e.id);
              setAdding(false);
            }}
          >
            {findClass(content, e.id).name} {e.level + 1}
          </button>
        ))}
        <button className="chip" aria-pressed={adding} onClick={() => setAdding(true)}>
          Add a class
        </button>
      </div>
      {adding && (
        <div className="choice-grid" style={{ marginTop: 10 }} role="group" aria-label="New class">
          {others.map((c) => {
            const blocker = multiclassBlocker(character, content, c.id);
            return (
              <button key={c.id} type="button" className="choice" aria-pressed={classId === c.id} disabled={Boolean(blocker)} onClick={() => setClassId(c.id)}>
                <strong>{c.name}</strong>
                <small>{blocker ?? `d${c.hitDie} Hit Point Die. ${multiclassGainsText(c.id)}`}</small>
              </button>
            );
          })}
        </div>
      )}
      </div>
      <div className="levelup-gain">
      <p className="levelup-brings">
        {cls.name} level {next}: {row.features.length ? row.features.join(", ") : "no new class features"}.
      </p>
      <h3>Hit points</h3>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="chip" aria-pressed={mode === "average"} onClick={() => setMode("average")}>
          Take the average ({cls.hitDie / 2 + 1})
        </button>
        <button className="chip" aria-pressed={mode === "roll"} onClick={() => setMode("roll")}>
          Enter a d{cls.hitDie} roll
        </button>
      </div>
      {mode === "roll" && (
        <label className="field" style={{ marginTop: 10 }}>
          <span>Your d{cls.hitDie} roll</span>
          <input className="input" type="number" inputMode="numeric" min={1} max={cls.hitDie} value={rolled} onChange={(e) => setRolled(e.target.value)} />
        </label>
      )}
      <p className="muted small" style={{ marginTop: 10 }}>
        Your Constitution modifier is added automatically. New choices, such as a subclass or an Ability Score Improvement, appear under To do.
      </p>
      <button className="btn btn-primary" disabled={!valid || (adding && !others.some((c) => c.id === classId))} onClick={() => onConfirm(classId, mode === "roll" ? rollValue : null)}>
        Reach level {total + 1}
      </button>
      </div>
      </div>
    </Drawer>
  );
}

/** What a class gives as a second class, in a few words. */
function multiclassGainsText(classId: string): string {
  const g = MULTICLASS_GAINS[classId];
  if (!g) return "";
  const armor = [g.armor.light && "Light", g.armor.medium && "Medium"].filter(Boolean).join(" and ");
  const parts = [
    armor && `${armor} armor`,
    g.armor.shield && "Shields",
    g.martial && "Martial weapons",
    g.skills.count && `${g.skills.count} skill`,
    g.tool,
  ].filter(Boolean);
  return parts.length ? `Gain ${parts.join(", ")}.` : "No new proficiencies.";
}
