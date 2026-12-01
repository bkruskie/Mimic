/**
 * Safety tools in the studio (safety.ts): lines, veils and the X-card in Prepare → Campaign, and the alert when a
 * player taps the X-card, which says only that someone did.
 */
import { SAFETY_TEXT_MAX, safetyOf, setSafety } from "@mimicbox/table";
import { useEffect, useState } from "react";
import type { StudioCampaign } from "./store";

type Update = (fn: (c: StudioCampaign) => StudioCampaign) => void;

export function SafetySettings({ campaign, update }: { campaign: StudioCampaign; update: Update }) {
  const s = safetyOf(campaign);
  const [lines, setLines] = useState(s.lines);
  const [veils, setVeils] = useState(s.veils);
  const changed = lines.trim() !== s.lines || veils.trim() !== s.veils;
  return (
    <section className="section" aria-label="Safety tools">
      <h2>Safety tools</h2>
      <p className="muted small" style={{ marginTop: 4 }}>
        Agreed with your players, at session zero or any time. They see these in their side panel.
      </p>
      <label className="field">
        <span>Lines: never in the game</span>
        <textarea className="input" rows={2} maxLength={SAFETY_TEXT_MAX} value={lines} onChange={(e) => setLines(e.target.value)} placeholder="Harm to children. Spiders." />
      </label>
      <label className="field">
        <span>Veils: can happen, off screen</span>
        <textarea className="input" rows={2} maxLength={SAFETY_TEXT_MAX} value={veils} onChange={(e) => setVeils(e.target.value)} placeholder="Torture. Graphic injuries." />
      </label>
      <div className="row">
        <button className="btn" disabled={!changed} onClick={() => update((c) => ({ ...c, ...setSafety(c, { lines, veils }) }))}>
          Save lines and veils
        </button>
      </div>
      <label className="row" style={{ alignItems: "center", gap: 8, minHeight: 44 }}>
        <input type="checkbox" checked={s.xcard} onChange={(e) => update((c) => ({ ...c, ...setSafety(c, { xcard: e.target.checked }) }))} />
        <span>Players can tap the X-card. You're told someone did, never who.</span>
      </label>
    </section>
  );
}

/** The alert when someone taps the X-card: until dismissed on this device. */
export function XCardAlert({ at }: { at: string | undefined }) {
  const [seen, setSeen] = useState(at ?? "");
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (at && at > seen) setShown(at);
  }, [at, seen]);
  if (!shown) return null;
  return (
    <div className="notice xcard-alert" role="alert">
      <p style={{ margin: 0 }}>
        <b>Someone tapped the X-card.</b> Change course: skip or rewind what's happening. No questions asked, and nobody needs to say why.
      </p>
      <button
        className="btn"
        onClick={() => {
          setSeen(shown);
          setShown(null);
        }}
      >
        Done
      </button>
    </div>
  );
}
