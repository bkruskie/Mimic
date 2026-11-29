/**
 * Prepare → Campaign → Copy to another campaign. The DM ticks maps, world entries, handouts, encounters,
 * adventures, pictures for the table, sounds and their own creatures here and copies them into another campaign
 * on this device, with their pictures, map tiles and sound files. What a copy is lives in
 * packages/table/src/library.ts.
 */
import { newId } from "@mimicbox/ruleset-dnd5e";
import { copyToCampaign, describeCount, emptyPick, type LibraryPick } from "@mimicbox/table";
import { useEffect, useState } from "react";
import { announceChange, storeCopies } from "./copyFiles";
import { hasAnything, PickList, pickSummary } from "./PickList";
import { getCampaign, listCampaigns, saveCampaign, STUDIO_CHANNEL, type StudioCampaign } from "./store";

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

  if (!others || !hasAnything(campaign)) return null;
  const summary = pickSummary(campaign, pick);
  const total = summary.total;
  const target = others.find((c) => c.id === to) ?? null;

  async function copy() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const fresh = await getCampaign(target.id);
      if (!fresh) throw new Error(`${target.name} isn't on this device any more.`);
      const r = copyToCampaign(campaign, fresh, pick, newId);
      const { value: copied, count, dropped } = await storeCopies(r, r.campaign);
      await saveCampaign({ ...fresh, ...copied });
      announceChange(target.id, STUDIO_CHANNEL);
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
          Maps, world entries, handouts, encounters, adventures, pictures for the table, sounds and your creatures can be copied into another campaign on this device. Create that campaign first, from <a href="#/">your campaigns</a>.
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
          <PickList
            source={campaign}
            pick={pick}
            onPick={(p) => {
              setResult(null);
              setError(null);
              setPick(p);
            }}
          />
          <div className="row">
            <button className="btn btn-primary" disabled={!total || !target || busy} onClick={() => void copy()}>
              {busy ? "Copying…" : `Copy to ${target?.name ?? "the campaign"}`}
            </button>
            <span className="muted small">{summary.text}</span>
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
