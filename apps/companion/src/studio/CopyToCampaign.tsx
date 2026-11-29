/**
 * Prepare → Campaign → Copy to another campaign: the campaign library's first slice. The DM ticks maps, world
 * entries, handouts, encounters, adventures, pictures for the table and sounds here and copies them into another
 * campaign on this device, with their pictures, map tiles and sound files. What a copy is lives in
 * packages/table/src/library.ts.
 */
import { newId } from "@mimicbox/ruleset-dnd5e";
import { copyToCampaign, countPick, describeCount, emptyPick, entriesInside, withNeeds, type LibraryPick } from "@mimicbox/table";
import { useEffect, useState } from "react";
import { StoredImage } from "./pictures";
import { getCampaign, listCampaigns, loadImage, loadSound, loadTiles, saveCampaign, saveImage, saveSound, saveTiles, STUDIO_CHANNEL, type StudioCampaign } from "./store";

type Kind = keyof LibraryPick;

/** One kind of thing, as check boxes; a picture shows beside its caption. */
function Choose({ legend, options, chosen, onToggle }: { legend: string; options: { id: string; label: string; imageId?: string }[]; chosen: string[]; onToggle: (id: string, on: boolean) => void }) {
  if (!options.length) return null;
  return (
    <fieldset className="field scene-picks">
      <legend>{legend}</legend>
      <div className="scene-pick-list">
        {options.map((o) => (
          <label key={o.id} className="check">
            <input type="checkbox" checked={chosen.includes(o.id)} onChange={(e) => onToggle(o.id, e.currentTarget.checked)} />
            {o.imageId && (
              <span className="pick-thumb">
                <StoredImage id={o.imageId} alt="" />
              </span>
            )}
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const LOOSE = "loose";

export function CopyToCampaign({ campaign }: { campaign: StudioCampaign }) {
  const [others, setOthers] = useState<StudioCampaign[] | null>(null);
  const [to, setTo] = useState("");
  const [pick, setPick] = useState<LibraryPick>(emptyPick);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ id: string; name: string; text: string; dropped: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    listCampaigns().then(
      (list) => {
        const rest = list.filter((c) => c.id !== campaign.id);
        setOthers(rest);
        setTo((t) => t || rest[0]?.id || "");
      },
      () => setOthers([]),
    );
  }, [campaign.id]);

  const scenes = campaign.scenes ?? [];
  const loose = scenes.filter((s) => !s.adventureId);
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const anything = [campaign.maps, campaign.world, campaign.handouts, campaign.encounters, campaign.scenes, campaign.art, campaign.sounds].some((l) => (l ?? []).length > 0);
  if (!others || !anything) return null;

  const toggle = (kind: Kind, id: string, on: boolean) => {
    setResult(null);
    setError(null);
    setPick((p) => {
      if (kind === "adventures" && id === LOOSE) {
        const ids = loose.map((s) => s.id);
        const next = { ...p, scenes: on ? [...new Set([...p.scenes, ...ids])] : p.scenes.filter((x) => !ids.includes(x)) };
        return on ? withNeeds(campaign, next) : next;
      }
      // An entry comes with the entries inside it, ticked or unticked together; each can still be unticked alone.
      const ids = kind === "entries" ? [id, ...entriesInside(campaign.world ?? [], id)] : [id];
      const next = { ...p, [kind]: on ? [...new Set([...p[kind], ...ids])] : p[kind].filter((x) => !ids.includes(x)) };
      // Ticking an encounter or an adventure ticks what it uses too; the DM can untick any of it.
      return on && (kind === "encounters" || kind === "adventures") ? withNeeds(campaign, next) : next;
    });
  };
  const count = countPick(campaign, pick);
  const total = Object.values(count).reduce((a, b) => a + b, 0);
  const target = others.find((c) => c.id === to) ?? null;

  async function copy() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const fresh = await getCampaign(target.id);
      if (!fresh) throw new Error(`${target.name} isn't on this device any more.`);
      const r = copyToCampaign(campaign, fresh, pick, newId);
      // Pictures and tiles first: the campaign is saved last, so a failure adds nothing to it.
      for (const t of r.tiles) {
        const tiles = await loadTiles(t.from);
        if (tiles.size) await saveTiles(t.to, tiles);
      }
      const lost = new Set<string>();
      for (const i of r.images) {
        const data = await loadImage(i.from);
        if (data) await saveImage(i.to, data);
        else lost.add(i.to);
      }
      // Scene art is nothing without its picture, and a sound without its file: those stay behind, and the DM is told.
      let copied = r.campaign;
      const dropped = [...r.dropped];
      for (const a of (copied.art ?? []).filter((x) => lost.has(x.imageId))) {
        dropped.push(`${a.caption || "A picture for the table"} wasn't copied: its picture isn't on this computer any more.`);
        copied = { ...copied, art: (copied.art ?? []).filter((x) => x.id !== a.id) };
      }
      for (const s of r.sounds) {
        const blob = await loadSound(s.from);
        if (blob) await saveSound(s.to, blob);
        else {
          const track = (copied.sounds ?? []).find((x) => x.id === s.to);
          dropped.push(`${track?.name ?? "A sound"} wasn't copied: its sound file isn't on this computer any more.`);
          copied = { ...copied, sounds: (copied.sounds ?? []).filter((x) => x.id !== s.to) };
        }
      }
      const count = { ...r.copied, art: r.copied.art - (r.campaign.art ?? []).length + (copied.art ?? []).length, sounds: r.copied.sounds - (r.campaign.sounds ?? []).length + (copied.sounds ?? []).length };
      await saveCampaign({ ...fresh, ...copied });
      if (globalThis.BroadcastChannel) {
        const channel = new BroadcastChannel(STUDIO_CHANNEL);
        channel.postMessage({ t: "campaign-changed", id: target.id });
        channel.close();
      }
      setResult({ id: target.id, name: target.name, text: describeCount(count), dropped });
      setPick(emptyPick());
    } catch (e) {
      setError(`Copying failed, so nothing was added to ${target.name}. ${e instanceof Error ? e.message : ""} Try again, or free some space on this device.`.replace(/\s+/g, " "));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="section" aria-labelledby="copy-heading">
      <h2 id="copy-heading">Copy to another campaign</h2>
      {others.length === 0 ? (
        <p className="muted small" style={{ marginTop: 4 }}>
          Maps, world entries, handouts, encounters, adventures, pictures for the table and sounds can be copied into another campaign on this device. Create that campaign first, from <a href="#/">your campaigns</a>.
        </p>
      ) : (
        <div className="stack" style={{ marginTop: 4 }}>
          <p className="muted small" style={{ margin: 0, maxWidth: "80ch" }}>
            Copies arrive hidden from players, with nothing revealed, shown or playing. Your players' tokens and the creatures a fight put on a map stay here, unless you've since moved them in Prepare. Ticking an adventure or encounter also ticks what it uses, and a world entry the entries inside it.
          </p>
          <label className="field" style={{ maxWidth: 420 }}>
            <span>Copy into</span>
            <select className="input" value={to} onChange={(e) => (setTo(e.target.value), setResult(null))}>
              {others.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <Choose legend="Adventures" options={[...(campaign.adventures ?? []).map((a) => ({ id: a.id, label: `${a.title} (${plural(scenes.filter((s) => s.adventureId === a.id).length, "scene")})` })), ...(loose.length ? [{ id: LOOSE, label: `Scenes in no adventure (${loose.length})` }] : [])]} chosen={[...pick.adventures, ...(loose.length && loose.every((s) => pick.scenes.includes(s.id)) ? [LOOSE] : [])]} onToggle={(id, on) => toggle("adventures", id, on)} />
          <Choose legend="Encounters" options={(campaign.encounters ?? []).map((e) => ({ id: e.id, label: e.name }))} chosen={pick.encounters} onToggle={(id, on) => toggle("encounters", id, on)} />
          <Choose legend="Maps" options={(campaign.maps ?? []).map((m) => ({ id: m.id, label: m.name }))} chosen={pick.maps} onToggle={(id, on) => toggle("maps", id, on)} />
          <Choose legend="World entries" options={(campaign.world ?? []).map((e) => ({ id: e.id, label: e.title }))} chosen={pick.entries} onToggle={(id, on) => toggle("entries", id, on)} />
          <Choose legend="Handouts" options={(campaign.handouts ?? []).map((h) => ({ id: h.id, label: h.title }))} chosen={pick.handouts} onToggle={(id, on) => toggle("handouts", id, on)} />
          <Choose legend="Pictures for the table" options={(campaign.art ?? []).map((a) => ({ id: a.id, label: a.caption || "No caption", imageId: a.imageId }))} chosen={pick.art} onToggle={(id, on) => toggle("art", id, on)} />
          <Choose legend="Sounds" options={(campaign.sounds ?? []).map((s) => ({ id: s.id, label: s.name }))} chosen={pick.sounds} onToggle={(id, on) => toggle("sounds", id, on)} />
          <div className="row">
            <button className="btn btn-primary" disabled={!total || !target || busy} onClick={() => void copy()}>
              {busy ? "Copying…" : `Copy to ${target?.name ?? "the campaign"}`}
            </button>
            <span className="muted small">{total ? `${describeCount(count)[0]!.toUpperCase()}${describeCount(count).slice(1)}` : "Nothing ticked yet"}</span>
          </div>
          {error && (
            <p className="notice" role="alert">
              {error}
            </p>
          )}
          {result && (
            <div className="notice notice-todo" role="status">
              <p style={{ margin: 0 }}>
                Copied {result.text} to {result.name}. None of it is shown to players or playing until you choose. <a href={`#/c/${result.id}`}>Open {result.name}</a>
              </p>
              {result.dropped.map((d) => (
                <p key={d} style={{ margin: "4px 0 0" }}>
                  {d}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
