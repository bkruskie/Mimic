/**
 * The DM's library (packages/table/src/dm-library.ts): reusable things kept on this computer outside any campaign,
 * and the DM's own creatures.
 *
 * - The Library screen (#/library, from the campaign list): write and edit your creatures, see what the library
 *   holds and add it to any campaign or take it out, and move the whole library as a `.mimicbox-library` file.
 * - Prepare → Library, in a campaign: add things from the library to this campaign, and save this campaign's
 *   things to the library. Both use the same check box picker as Copy to another campaign.
 */
import { ABILITIES, ABILITY_NAMES, CHALLENGE_RATINGS, CREATURE_SECTIONS, CREATURE_SIZES, blankCreature, checkCreature, creatureMonster, crValue, newId, type Ability, type CreatureSection, type HomebrewCreature } from "@mimicbox/ruleset-dnd5e";
import {
  LibraryImportError,
  addFromLibrary,
  describeCount,
  emptyPick,
  encountersWith,
  exportLibrary,
  importLibrary,
  libraryAsCampaign,
  mergeLibrary,
  removeCreature,
  removeFromLibrary,
  saveCreature,
  saveToLibrary,
  type LibraryPick,
} from "@mimicbox/table";
import { useEffect, useRef, useState } from "react";
import { downloadJson } from "../lib/download";
import { BackIcon } from "../lib/icons";
import { StatBlock } from "./Bestiary";
import { announceChange, storeCopies } from "./copyFiles";
import { hasAnything, PickList, pickSummary } from "./PickList";
import { deleteImage, deleteSound, deleteTiles, getCampaign, listCampaigns, loadImage, loadTiles, saveCampaign, STUDIO_CHANNEL, type StudioCampaign, type StudioLibrary } from "./store";
import { useLibrary } from "./useLibrary";

type Update = (fn: (c: StudioCampaign) => StudioCampaign) => void;
type Note = { text: string; dropped: string[]; link?: { href: string; label: string } };

const failed = (what: string, e: unknown) => `${what} ${e instanceof Error ? e.message : ""} Try again, or free some space on this device.`.replace(/\s+/g, " ");

/** A result or an error under a picker. */
function Outcome({ note, error }: { note: Note | null; error: string | null }) {
  return (
    <>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {note && (
        <div className="notice notice-todo" role="status">
          <p style={{ margin: 0 }}>
            {note.text}
            {note.link && (
              <>
                {" "}
                <a href={note.link.href}>{note.link.label}</a>
              </>
            )}
          </p>
          {note.dropped.map((d) => (
            <p key={d} style={{ margin: "4px 0 0" }}>
              {d}
            </p>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * Adds library things to a campaign. The plan is made once with recorded ids, its files are stored, and then the
 * same copy is replayed onto the campaign as it is now, so nothing a player did meanwhile is lost.
 */
async function planAdd(lib: StudioLibrary, campaign: StudioCampaign, pick: LibraryPick) {
  const ids: string[] = [];
  const record = () => {
    const id = newId();
    ids.push(id);
    return id;
  };
  const plan = addFromLibrary(lib, campaign, pick, record);
  const stored = await storeCopies(plan, plan.campaign);
  const lostArt = new Set((plan.campaign.art ?? []).filter((a) => !(stored.value.art ?? []).includes(a)).map((a) => a.id));
  const lostSounds = new Set((plan.campaign.sounds ?? []).filter((s) => !(stored.value.sounds ?? []).includes(s)).map((s) => s.id));
  const apply = (c: StudioCampaign): StudioCampaign => {
    let i = 0;
    const next = addFromLibrary(lib, c, pick, () => ids[i++] ?? newId()).campaign;
    return { ...next, art: (next.art ?? []).filter((a) => !lostArt.has(a.id)), sounds: (next.sounds ?? []).filter((s) => !lostSounds.has(s.id)) };
  };
  return { apply, count: stored.count, dropped: stored.dropped };
}

/** Prepare → Library: add from the library to this campaign, and save this campaign's things to the library. */
export function PrepareLibrary({ campaign, update }: { campaign: StudioCampaign; update: Update }) {
  const { library, error: loadError, save } = useLibrary();
  const [addPick, setAddPick] = useState<LibraryPick>(emptyPick);
  const [savePick, setSavePick] = useState<LibraryPick>(emptyPick);
  const [busy, setBusy] = useState<"add" | "save" | null>(null);
  const [addNote, setAddNote] = useState<Note | null>(null);
  const [saveNote, setSaveNote] = useState<Note | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  if (loadError) return <p className="notice">{loadError}</p>;
  if (!library) return <p className="muted">Opening your library…</p>;
  const shelf = libraryAsCampaign(library);
  const adding = pickSummary(shelf, addPick);
  const saving = pickSummary(campaign, savePick);

  async function add() {
    setBusy("add");
    setAddError(null);
    try {
      const r = await planAdd(library!, campaign, addPick);
      update(r.apply);
      setAddNote({ text: `Added ${describeCount(r.count)} to ${campaign.name}, hidden from players until you show them.`, dropped: r.dropped });
      setAddPick(emptyPick());
    } catch (e) {
      setAddError(failed(`Adding failed, so nothing was added to ${campaign.name}.`, e));
    } finally {
      setBusy(null);
    }
  }
  async function saveTo() {
    setBusy("save");
    setSaveError(null);
    try {
      const r = saveToLibrary(library!, campaign, savePick, newId);
      const { value, count, dropped } = await storeCopies(r, r.library);
      await save(value);
      setSaveNote({ text: `Saved ${describeCount(count)} to your library. Any campaign can add ${count.maps + count.entries + count.handouts + count.encounters + count.adventures + count.scenes + count.art + count.sounds + count.creatures === 1 ? "it" : "them"} from here.`, dropped });
      setSavePick(emptyPick());
    } catch (e) {
      setSaveError(failed("Saving failed, so nothing was added to your library.", e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <section className="section" aria-labelledby="from-library-heading">
        <div className="spread" style={{ flexWrap: "wrap", gap: 8 }}>
          <h2 id="from-library-heading">Add from your library</h2>
          <a className="btn btn-quiet" href="#/library">
            Open your library
          </a>
        </div>
        {hasAnything(shelf) ? (
          <div className="stack" style={{ marginTop: 4 }}>
            <p className="muted small" style={{ margin: 0, maxWidth: "80ch" }}>
              Things you add arrive hidden from players, with nothing revealed or shown. An encounter brings your creatures with it.
            </p>
            <PickList source={shelf} pick={addPick} onPick={(p) => (setAddPick(p), setAddNote(null), setAddError(null))} />
            <div className="row" style={{ flexWrap: "wrap", alignItems: "center" }}>
              <button className="btn btn-primary" disabled={!adding.total || busy !== null} onClick={() => void add()}>
                {busy === "add" ? "Adding…" : `Add to ${campaign.name}`}
              </button>
              <span className="muted small">{adding.text}</span>
            </div>
            <Outcome note={addNote} error={addError} />
          </div>
        ) : (
          <p className="muted small" style={{ marginTop: 4, maxWidth: "80ch" }}>
            Your library is empty. Save maps, encounters, world entries and more from this campaign below, and any of your campaigns can use them. Write your own creatures in <a href="#/library">your library</a>.
          </p>
        )}
      </section>
      <section className="section" aria-labelledby="to-library-heading">
        <h2 id="to-library-heading">Save to your library</h2>
        {hasAnything(campaign) ? (
          <div className="stack" style={{ marginTop: 4 }}>
            <p className="muted small" style={{ margin: 0, maxWidth: "80ch" }}>
              The library keeps a copy on this computer, outside any campaign. Your players' tokens and the creatures a fight put on a map stay here.
            </p>
            <PickList source={campaign} pick={savePick} onPick={(p) => (setSavePick(p), setSaveNote(null), setSaveError(null))} />
            <div className="row" style={{ flexWrap: "wrap", alignItems: "center" }}>
              <button className="btn" disabled={!saving.total || busy !== null} onClick={() => void saveTo()}>
                {busy === "save" ? "Saving…" : "Save to your library"}
              </button>
              <span className="muted small">{saving.text}</span>
            </div>
            <Outcome note={saveNote} error={saveError} />
          </div>
        ) : (
          <p className="muted small" style={{ marginTop: 4 }}>
            Nothing to save yet. Prepare a map, an encounter or a world entry first.
          </p>
        )}
      </section>
    </>
  );
}

/** The Library screen. */
export function LibraryScreen() {
  const { library, error, save } = useLibrary();
  const [editing, setEditing] = useState<HomebrewCreature | null>(null);
  useEffect(() => {
    document.title = "Your library · Mimic Box";
  }, []);
  return (
    <main className="screen library-screen">
      <header className="library-head">
        <a className="btn btn-quiet table-bar-btn" href="#/" aria-label="Back to your campaigns">
          <BackIcon width={22} height={22} />
        </a>
        <div>
          <h1>Your library</h1>
          <p className="muted small" style={{ margin: 0 }}>
            Maps, world entries, handouts, encounters, adventures, pictures, sounds and your own creatures, kept on this computer for any campaign.
          </p>
        </div>
      </header>
      {error && <p className="notice">{error}</p>}
      {!library ? (
        !error && <p className="muted">Opening your library…</p>
      ) : editing ? (
        <CreatureEditor
          key={editing.id}
          initial={editing}
          isNew={!library.creatures.some((c) => c.id === editing.id)}
          usedBy={encountersWith(library, editing.id)}
          onSave={async (draft) => {
            const r = saveCreature(library, draft);
            if (!r.library) return r.problems;
            try {
              await save(r.library);
            } catch (e) {
              return [failed("Saving the creature failed.", e)];
            }
            setEditing(null);
            return [];
          }}
          onDelete={async () => {
            await save(removeCreature(library, editing.id));
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <div className="library-grid">
          <Creatures library={library} onEdit={setEditing} />
          <Contents library={library} save={save} />
          <LibraryFiles library={library} save={save} />
        </div>
      )}
    </main>
  );
}

function Creatures({ library, onEdit }: { library: StudioLibrary; onEdit: (c: HomebrewCreature) => void }) {
  const list = [...library.creatures].sort((a, b) => crValue(a.cr) - crValue(b.cr) || a.name.localeCompare(b.name));
  return (
    <section className="section panel library-creatures" aria-labelledby="creatures-heading">
      <div className="spread" style={{ flexWrap: "wrap", gap: 8 }}>
        <h2 id="creatures-heading">Your creatures</h2>
        <button className="btn btn-primary" onClick={() => onEdit(blankCreature(newId()))}>
          New creature
        </button>
      </div>
      {list.length === 0 ? (
        <p className="muted small" style={{ maxWidth: "80ch" }}>
          Write stat blocks of your own: scores, hit points, and actions whose attacks and damage roll in one tap. They show up in the bestiary search in every campaign, next to the SRD's monsters.
        </p>
      ) : (
        <ul className="rows" aria-label="Your creatures">
          {list.map((c) => (
            <li key={c.id} className="resource spread">
              <span>
                {c.name}
                <br />
                <span className="muted small">
                  CR {c.cr}, AC {c.ac}, HP {creatureMonster(c).hp.average}. {c.size} {c.type}
                </span>
              </span>
              <button className="btn" aria-label={`Edit ${c.name}`} onClick={() => onEdit(c)}>
                Edit
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What the library holds: tick things to add them to a campaign, or to take them out of the library. */
function Contents({ library, save }: { library: StudioLibrary; save: (l: StudioLibrary) => Promise<void> }) {
  const [campaigns, setCampaigns] = useState<StudioCampaign[] | null>(null);
  const [to, setTo] = useState("");
  const [pick, setPick] = useState<LibraryPick>(emptyPick);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    listCampaigns().then(
      (l) => (setCampaigns(l), setTo((t) => t || l[0]?.id || "")),
      () => setCampaigns([]),
    );
  }, []);
  const shelf = libraryAsCampaign(library);
  const summary = pickSummary(shelf, pick);
  const target = campaigns?.find((c) => c.id === to) ?? null;
  const changed = (p: LibraryPick) => (setPick(p), setNote(null), setError(null), setConfirm(false));

  async function add() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const fresh = await getCampaign(target.id);
      if (!fresh) throw new Error(`${target.name} isn't on this device any more.`);
      const r = await planAdd(library, fresh, pick);
      await saveCampaign(r.apply(fresh));
      announceChange(target.id, STUDIO_CHANNEL);
      setNote({ text: `Added ${describeCount(r.count)} to ${target.name}, hidden from players until you show them.`, dropped: r.dropped, link: { href: `#/c/${target.id}`, label: `Open ${target.name}` } });
      setPick(emptyPick());
    } catch (e) {
      setError(failed(`Adding failed, so nothing was added to ${target.name}.`, e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      const r = removeFromLibrary(library, pick);
      await save(r.library);
      // The files go after the library is saved: if this fails, all that's left is an unused file.
      await Promise.all([...r.tiles.map(deleteTiles), ...r.images.map(deleteImage), ...r.sounds.map(deleteSound)]).catch(() => undefined);
      const kept = pick.creatures.filter((id) => r.library.creatures.some((c) => c.id === id));
      setNote({ text: `Took ${describeCount(r.removed)} out of your library. Campaigns that added them keep their copies.`, dropped: kept.length ? [`${kept.length === 1 ? "A creature stays" : `${kept.length} creatures stay`}: an encounter in your library still fights with ${kept.length === 1 ? "it" : "them"}.`] : [] });
      setPick(emptyPick());
    } catch (e) {
      setError(failed("Removing failed, so the library is unchanged.", e));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  const things = hasAnything({ ...shelf, creatures: [] });
  return (
    <section className="section panel library-contents" aria-labelledby="contents-heading">
      <h2 id="contents-heading">In your library</h2>
      {!things && !library.creatures.length ? (
        <p className="muted small" style={{ maxWidth: "80ch" }}>
          Nothing yet. In a campaign, open Prepare → Library and save maps, encounters, world entries, handouts, adventures, pictures and sounds here. Then any campaign can add them.
        </p>
      ) : (
        <div className="stack" style={{ marginTop: 4 }}>
          <PickList source={shelf} pick={pick} onPick={changed} />
          {campaigns && campaigns.length > 0 ? (
            <label className="field" style={{ maxWidth: 420 }}>
              <span>Add to</span>
              <select className="input" value={to} onChange={(e) => (setTo(e.target.value), setNote(null))}>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            campaigns && (
              <p className="muted small">
                Create a campaign from <a href="#/">your campaigns</a> to add these to it.
              </p>
            )
          )}
          <div className="row" style={{ flexWrap: "wrap", alignItems: "center" }}>
            {target && (
              <button className="btn" disabled={!summary.total || busy} onClick={() => void add()}>
                {busy && !confirm ? "Adding…" : `Add to ${target.name}`}
              </button>
            )}
            {confirm ? (
              <>
                <button className="btn btn-danger" disabled={busy} onClick={() => void remove()}>
                  Remove {summary.total === 1 ? "it" : "them"} from the library
                </button>
                <button className="btn" onClick={() => setConfirm(false)}>
                  Keep {summary.total === 1 ? "it" : "them"}
                </button>
              </>
            ) : (
              <button className="btn btn-quiet" disabled={!summary.total || busy} onClick={() => setConfirm(true)}>
                Remove from library
              </button>
            )}
            <span className="muted small">{summary.text}</span>
          </div>
          {confirm && <p className="muted small">This deletes the library's copies and their pictures and map images from this computer. Campaigns keep their own copies.</p>}
          <Outcome note={note} error={error} />
        </div>
      )}
    </section>
  );
}

/** Moving the library: download it as a file, and import one (yours from another computer, or a friend's). */
function LibraryFiles({ library, save }: { library: StudioLibrary; save: (l: StudioLibrary) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [error, setError] = useState<string | null>(null);
  const empty = !hasAnything(libraryAsCampaign(library));

  async function download() {
    const tiles: Record<string, Record<string, string>> = {};
    for (const m of library.maps) tiles[m.id] = Object.fromEntries(await loadTiles(m.id));
    const images: Record<string, string> = {};
    for (const id of new Set([...library.handouts.flatMap((h) => (h.imageId ? [h.imageId] : [])), ...library.world.flatMap((e) => (e.image ? [e.image.id] : [])), ...library.art.map((a) => a.imageId)])) {
      const data = await loadImage(id);
      if (data) images[id] = data;
    }
    downloadJson(exportLibrary(library, tiles, images), `Library ${new Date().toISOString().slice(0, 10)}.mimicbox-library`);
  }
  async function onImport(file: File) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const { library: imported, tiles, images } = importLibrary(JSON.parse(await file.text()));
      const r = mergeLibrary(library, imported, newId);
      const { value, count } = await storeCopies(r, r.library, { tiles, images });
      await save(value);
      setNote({ text: `Imported ${describeCount(count)} into your library, alongside what was already here.`, dropped: [] });
    } catch (e) {
      setError(e instanceof SyntaxError ? "That file isn't valid JSON, so it can't be a library." : e instanceof LibraryImportError ? e.message : failed("Importing failed, so your library is unchanged.", e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="section panel library-files" aria-labelledby="library-files-heading">
      <h2 id="library-files-heading">Move or share</h2>
      <p className="muted small" style={{ maxWidth: "80ch" }}>
        Download your library as one file to move it to another computer or give it to another DM. Importing a library adds to the one here and replaces nothing. Sounds stay on this computer and aren't in the file.
      </p>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button className="btn" disabled={empty} onClick={() => void download()}>
          Download the library
        </button>
        <button className="btn" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? "Importing…" : "Import a library"}
        </button>
        <input
          ref={input}
          type="file"
          accept=".mimicbox-library,.json,application/json"
          hidden
          aria-label="Library file"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onImport(f);
            e.target.value = "";
          }}
        />
      </div>
      <Outcome note={note} error={error} />
    </section>
  );
}

// Writing a creature.

interface ActionDraft {
  key: string;
  section: CreatureSection;
  name: string;
  attack: string;
  damage: string;
  text: string;
}

interface Draft {
  id: string;
  name: string;
  size: HomebrewCreature["size"];
  type: string;
  alignment: string;
  cr: string;
  ac: string;
  hp: string;
  initiative: string;
  speed: string;
  abilities: Record<Ability, string>;
  saves: Ability[];
  senses: string;
  languages: string;
  actions: ActionDraft[];
}

const toDraft = (c: HomebrewCreature): Draft => ({
  ...c,
  ac: String(c.ac),
  initiative: String(c.initiative),
  abilities: Object.fromEntries(ABILITIES.map((a) => [a, String(c.abilities[a])])) as Record<Ability, string>,
  actions: c.actions.map((a) => ({ key: newId(), section: a.section, name: a.name, attack: a.attack === null ? "" : String(a.attack), damage: a.damage ?? "", text: a.text })),
});

/** A whole number as typed ("+5", "−2"), or NaN so the check names the field. */
const whole = (s: string) => (/^[+\-−]?\d+$/.test(s.trim()) ? Number(s.trim().replace("−", "-")) : Number.NaN);

const fromDraft = (d: Draft) => ({
  ...d,
  ac: whole(d.ac),
  initiative: whole(d.initiative),
  abilities: Object.fromEntries(ABILITIES.map((a) => [a, whole(d.abilities[a])])),
  actions: d.actions.map((a) => ({ section: a.section, name: a.name, attack: a.attack.trim() ? whole(a.attack) : null, damage: a.damage.trim() || null, text: a.text })),
  updatedAt: new Date().toISOString(),
});

const CR_LIST = Object.keys(CHALLENGE_RATINGS).sort((a, b) => crValue(a) - crValue(b));

function CreatureEditor({ initial, isNew, usedBy, onSave, onDelete, onCancel }: { initial: HomebrewCreature; isNew: boolean; usedBy: string[]; onSave: (draft: unknown) => Promise<string[]>; onDelete: () => Promise<void>; onCancel: () => void }) {
  const [d, setD] = useState<Draft>(() => toDraft(initial));
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const checked = checkCreature(fromDraft(d));
  const preview = checked.creature ? creatureMonster(checked.creature) : null;
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const setAction = (key: string, p: Partial<ActionDraft>) => setD((x) => ({ ...x, actions: x.actions.map((a) => (a.key === key ? { ...a, ...p } : a)) }));
  const title = d.name.trim() || "New creature";

  return (
    <div className="creature-editor">
      <form
        className="section panel stack"
        aria-labelledby="creature-heading"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const out = await onSave(fromDraft(d));
          setBusy(false);
          setProblems(out);
        }}
      >
        <h2 id="creature-heading">{isNew ? "New creature" : `Edit ${title}`}</h2>
        <div className="creature-fields">
          <label className="field wide-field">
            <span>Name</span>
            <input className="input" value={d.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder="Bog hag" />
          </label>
          <label className="field">
            <span>Size</span>
            <select className="input" value={d.size} onChange={(e) => set({ size: e.target.value as Draft["size"] })}>
              {CREATURE_SIZES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Type</span>
            <input className="input" value={d.type} maxLength={60} onChange={(e) => set({ type: e.target.value })} placeholder="Fey" />
          </label>
          <label className="field">
            <span>Alignment</span>
            <input className="input" value={d.alignment} maxLength={40} onChange={(e) => set({ alignment: e.target.value })} placeholder="Neutral Evil" />
          </label>
          <label className="field">
            <span>Challenge rating</span>
            <select className="input" value={d.cr} onChange={(e) => set({ cr: e.target.value })}>
              {CR_LIST.map((cr) => (
                <option key={cr} value={cr}>
                  {cr} ({CHALLENGE_RATINGS[cr]!.xp.toLocaleString()} XP)
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Armor class</span>
            <input className="input" inputMode="numeric" value={d.ac} onChange={(e) => set({ ac: e.target.value })} />
          </label>
          <label className="field">
            <span>Hit points (dice)</span>
            <input className="input" value={d.hp} maxLength={20} onChange={(e) => set({ hp: e.target.value })} placeholder="8d8+16" />
          </label>
          <label className="field">
            <span>Initiative bonus</span>
            <input className="input" inputMode="numeric" value={d.initiative} onChange={(e) => set({ initiative: e.target.value })} />
          </label>
          <label className="field wide-field">
            <span>Speed</span>
            <input className="input" value={d.speed} maxLength={80} onChange={(e) => set({ speed: e.target.value })} placeholder="30 ft., swim 30 ft." />
          </label>
        </div>
        <fieldset className="field scene-picks">
          <legend>Ability scores</legend>
          <div className="creature-abilities">
            {ABILITIES.map((a) => (
              <label key={a} className="field">
                <span>{ABILITY_NAMES[a]}</span>
                <input className="input" inputMode="numeric" value={d.abilities[a]} onChange={(e) => set({ abilities: { ...d.abilities, [a]: e.target.value } })} />
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="field scene-picks">
          <legend>Proficient saving throws</legend>
          <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            {ABILITIES.map((a) => (
              <button key={a} type="button" className="chip" aria-pressed={d.saves.includes(a)} onClick={() => set({ saves: d.saves.includes(a) ? d.saves.filter((x) => x !== a) : ABILITIES.filter((x) => x === a || d.saves.includes(x)) })}>
                {ABILITY_NAMES[a]}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="creature-fields">
          <label className="field wide-field">
            <span>Senses</span>
            <input className="input" value={d.senses} maxLength={160} onChange={(e) => set({ senses: e.target.value })} placeholder="darkvision 60 ft.; Passive Perception 11" />
          </label>
          <label className="field wide-field">
            <span>Languages</span>
            <input className="input" value={d.languages} maxLength={160} onChange={(e) => set({ languages: e.target.value })} placeholder="Common, Sylvan" />
          </label>
        </div>

        <h3>Traits and actions</h3>
        <p className="muted small" style={{ margin: 0, maxWidth: "80ch" }}>
          Give an attack its bonus to hit (+5) and its damage dice (2d6+3), and both roll from the stat block. Damage written as 3 (1d6) in the description rolls too.
        </p>
        {d.actions.map((a, i) => (
          <fieldset key={a.key} className="field scene-picks creature-action">
            <legend>{a.name.trim() || `Trait or action ${i + 1}`}</legend>
            <div className="creature-fields">
              <label className="field">
                <span>Kind</span>
                <select className="input" value={a.section} onChange={(e) => setAction(a.key, { section: e.target.value as CreatureSection })}>
                  {CREATURE_SECTIONS.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Name</span>
                <input className="input" value={a.name} maxLength={60} onChange={(e) => setAction(a.key, { name: e.target.value })} placeholder="Claws" />
              </label>
              <label className="field">
                <span>Attack bonus</span>
                <input className="input" inputMode="numeric" value={a.attack} onChange={(e) => setAction(a.key, { attack: e.target.value })} placeholder="None" />
              </label>
              <label className="field">
                <span>Damage dice</span>
                <input className="input" value={a.damage} maxLength={20} onChange={(e) => setAction(a.key, { damage: e.target.value })} placeholder="None" />
              </label>
            </div>
            <label className="field">
              <span>Description</span>
              <textarea className="input" rows={2} maxLength={1000} value={a.text} onChange={(e) => setAction(a.key, { text: e.target.value })} placeholder="Slashing damage, reach 5 ft." />
            </label>
            <button type="button" className="btn btn-quiet" aria-label={`Remove ${a.name.trim() || `trait or action ${i + 1}`}`} onClick={() => set({ actions: d.actions.filter((x) => x.key !== a.key) })}>
              Remove
            </button>
          </fieldset>
        ))}
        {d.actions.length < 12 && (
          <button type="button" className="btn" onClick={() => set({ actions: [...d.actions, { key: newId(), section: d.actions.length ? "Actions" : "Traits", name: "", attack: "", damage: "", text: "" }] })}>
            Add a trait or action
          </button>
        )}

        {problems.length > 0 && (
          <div className="notice" role="alert">
            <p style={{ margin: 0 }}>The creature wasn't saved. Fix these first:</p>
            <ul style={{ margin: "4px 0 0" }}>
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save creature"}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          {!isNew &&
            (confirmDelete ? (
              <button type="button" className="btn btn-danger" onClick={() => void onDelete()}>
                Delete {initial.name}
              </button>
            ) : (
              <button type="button" className="btn btn-quiet" onClick={() => setConfirmDelete(true)}>
                Delete
              </button>
            ))}
        </div>
        {confirmDelete && (
          <p className="muted small">
            {usedBy.length ? `${usedBy.join(", ")} in your library ${usedBy.length === 1 ? "fights" : "fight"} with this creature and would lose its stat block. ` : ""}
            Campaigns that use it keep their own copy.
          </p>
        )}
      </form>
      <section className="section creature-preview" aria-labelledby="preview-heading">
        <h2 id="preview-heading">{preview ? preview.name : "Stat block"}</h2>
        {preview ? (
          // Rolls here are tries: they aren't logged in any campaign.
          <StatBlock monster={preview} who={preview.name} hp={null} onRoll={() => undefined} />
        ) : (
          <p className="muted small">The stat block appears here once the creature has a name, numbers that fit and dice it can roll.</p>
        )}
      </section>
    </div>
  );
}
