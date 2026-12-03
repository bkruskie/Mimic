/**
 * The game clock in Play → Session (clock.ts): the DM moves time on as the party searches, travels and rests, and
 * chooses whether players see it. Moving it on sets off scene events planned for a time.
 */
import { advanceClock, clockOf, DAY, describeClock, setClock, showClock, untilHour } from "@mimicbox/table";
import { useState } from "react";
import type { StudioCampaign } from "./store";

type Update = (fn: (c: StudioCampaign) => StudioCampaign) => void;

const STEPS: { label: string; minutes: (now: number) => number }[] = [
  { label: "+10 minutes", minutes: () => 10 },
  { label: "+1 hour", minutes: () => 60 },
  { label: "Long rest (+8 hours)", minutes: () => 8 * 60 },
  { label: "Next morning (7 am)", minutes: (now) => untilHour(now, 7) },
];

export function GameClockPlay({ campaign, update }: { campaign: StudioCampaign; update: Update }) {
  const k = clockOf(campaign);
  const [setting, setSetting] = useState(false);
  const [day, setDay] = useState("");
  const [hour, setHour] = useState("");
  const [minute, setMinute] = useState("");
  const startSetting = () => {
    setDay(String(Math.floor(k.minutes / DAY) + 1));
    setHour(String(Math.floor((k.minutes % DAY) / 60)));
    setMinute(String(k.minutes % 60));
    setSetting(true);
  };
  const num = (s: string) => Number(s.trim());
  const valid = [day, hour, minute].every((s) => s.trim() !== "" && Number.isInteger(num(s))) && num(day) >= 1 && num(hour) >= 0 && num(hour) <= 23 && num(minute) >= 0 && num(minute) <= 59;
  return (
    <section className="section" aria-label="Game clock">
      <h2>Game clock</h2>
      <p role="status" style={{ marginTop: 4 }}>
        <b>{describeClock(k.minutes)}</b>
      </p>
      <div className="row" style={{ flexWrap: "wrap" }}>
        {STEPS.map((s) => (
          <button key={s.label} className="btn" onClick={() => update((c) => ({ ...c, ...advanceClock(c, s.minutes(clockOf(c).minutes)) }))}>
            {s.label}
          </button>
        ))}
        {!setting && (
          <button className="btn" onClick={startSetting}>
            Set the time
          </button>
        )}
      </div>
      {setting && (
        <form
          className="row"
          style={{ alignItems: "end", flexWrap: "wrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            update((c) => ({ ...c, ...setClock(c, num(day), num(hour), num(minute)) }));
            setSetting(false);
          }}
        >
          <label className="field" style={{ width: 80 }}>
            <span>Day</span>
            <input className="input" inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label className="field" style={{ width: 80 }}>
            <span>Hour (0–23)</span>
            <input className="input" inputMode="numeric" value={hour} onChange={(e) => setHour(e.target.value)} />
          </label>
          <label className="field" style={{ width: 80 }}>
            <span>Minute</span>
            <input className="input" inputMode="numeric" value={minute} onChange={(e) => setMinute(e.target.value)} />
          </label>
          <button className="btn primary" type="submit" disabled={!valid}>
            Set clock
          </button>
          <button className="btn" type="button" onClick={() => setSetting(false)}>
            Cancel
          </button>
          {!valid && <p className="muted small" style={{ width: "100%" }}>Day is 1 or more, hour 0 to 23, minute 0 to 59.</p>}
        </form>
      )}
      <label className="row" style={{ alignItems: "center", gap: 8, minHeight: 44 }}>
        <input type="checkbox" checked={k.shown} onChange={(e) => update((c) => ({ ...c, ...showClock(c, e.target.checked) }))} />
        <span>Players see the time</span>
      </label>
    </section>
  );
}
