/**
 * Scene events in the studio (events.ts): planned in a scene's form in Prepare, and set off in Play — by the DM's
 * tap, as the scene begins, after another event, or when the party walks into a spot on the map.
 */
import {
  EVENT_DELAY_MAX,
  EVENT_KINDS,
  EVENT_TEXT_MAX,
  EVENT_TITLE_MAX,
  EVENTS_PER_SCENE_MAX,
  columns,
  describeEvent,
  describeWhen,
  eventsEntered,
  eventsDue,
  DAY,
  clockOf,
  fireEvent,
  resetEvents,
  rows,
  startEvents,
  type EventDo,
  type EventKind,
  type EventWhen,
  type HostCampaign,
  type Scene,
  type SceneEvent,
} from "@mimicbox/table";
import { newId } from "@mimicbox/ruleset-dnd5e";
import { useCallback, useEffect, useRef, useState } from "react";
import { runWithDice } from "./Encounters";
import { mixer } from "./mixer";
import type { StudioCampaign } from "./store";

type Update = (fn: (c: StudioCampaign) => StudioCampaign) => void;

const KIND_NAMES: Record<EventKind, string> = {
  narrate: "Read something to the table",
  handout: "Show a handout",
  entry: "Reveal a world page",
  map: "Show a map",
  fight: "Run a fight",
  token: "Bring out a hidden token",
  door: "Open, close, lock or unlock a door",
  sound: "Play a sound",
};
const REACH: [number, string][] = [
  [0, "Onto the square"],
  [1, "Within 5 ft"],
  [2, "Within 10 ft"],
  [3, "Within 15 ft"],
  [4, "Within 20 ft"],
  [6, "Within 30 ft"],
];

// ---------- Play: setting events off ----------

/**
 * Sets events off for the campaign: when the DM asks, as a scene begins, when the party's tokens reach a spot, and
 * after a delay. Returns the function the Play panel calls.
 */
export function useSceneEvents(campaign: StudioCampaign, update: Update) {
  const timers = useRef(new Set<number>());
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const soundsRef = useRef(campaign.sounds);
  soundsRef.current = campaign.sounds;
  const fire = useCallback(
    (sceneId: string, eventId: string, found?: boolean) => {
      let effects: ReturnType<typeof fireEvent>["effects"] | null = null;
      update((c) => {
        const r = fireEvent(c, sceneId, eventId, { runFight: (x: HostCampaign, id: string) => runWithDice(x as StudioCampaign, id), newId, found });
        effects = r.effects;
        return r.campaign as StudioCampaign;
      });
      const fx = effects as ReturnType<typeof fireEvent>["effects"] | null;
      if (!fx) return;
      for (const id of fx.sounds) {
        const track = soundsRef.current?.find((s) => s.id === id);
        if (track) void mixer.play(track).catch(() => undefined);
      }
      for (const l of fx.later) {
        const t = window.setTimeout(() => {
          timers.current.delete(t);
          fire(l.sceneId, l.eventId);
        }, l.seconds * 1000);
        timers.current.add(t);
      }
    },
    [update],
  );
  // A scene beginning sets off its "when the scene begins" events.
  const sceneId = campaign.currentSceneId ?? null;
  const lastScene = useRef(sceneId);
  useEffect(() => {
    if (sceneId === lastScene.current) return;
    lastScene.current = sceneId;
    const scene = (campaign.scenes ?? []).find((s) => s.id === sceneId);
    if (scene) for (const e of startEvents(scene)) fire(scene.id, e.id);
  }, [sceneId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The game clock reaching an event's time.
  const minutes = campaign.clock?.minutes;
  useEffect(() => {
    if (!sceneId) return;
    for (const e of eventsDue(campaign)) fire(sceneId, e.id);
  }, [minutes, sceneId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The party walking into a spot.
  const map = (campaign.maps ?? []).find((m) => m.id === campaign.activeMapId);
  useEffect(() => {
    if (!sceneId) return;
    for (const e of eventsEntered(campaign)) fire(sceneId, e.id);
  }, [map?.tokens, sceneId]); // eslint-disable-line react-hooks/exhaustive-deps
  return fire;
}

/** The scene's events in Play: what's next, what waits on a check, and what has happened. */
export function EventsPlay({ campaign, scene, update, onFire }: { campaign: StudioCampaign; scene: Scene; update: Update; onFire: (sceneId: string, eventId: string, found?: boolean) => void }) {
  const events = scene.events ?? [];
  if (!events.length) return null;
  const asking = events.filter((e) => e.state === "asking");
  const pending = events.filter((e) => !e.state);
  const done = events.filter((e) => e.state === "done" || e.state === "missed");
  return (
    <div className="scene-events" aria-label="Events in this scene" role="group">
      {asking.map((e) => (
        <div key={e.id} className="event-ask" role="group" aria-label={`Check for ${e.title}`}>
          <p style={{ margin: 0 }}>
            <b>{e.title}</b>: ask for {e.check!.what}, DC {e.check!.dc}.
          </p>
          <div className="row">
            <button className="btn btn-primary" onClick={() => onFire(scene.id, e.id, true)}>
              They found it
            </button>
            <button className="btn" onClick={() => onFire(scene.id, e.id, false)}>
              They missed it
            </button>
          </div>
        </div>
      ))}
      {pending.length > 0 && <h3 className="small-heading">Next in this scene</h3>}
      <ul className="rows">
        {pending.map((e, i) => (
          <li key={e.id} className={`resource spread event-row${i === 0 ? " next" : ""}`}>
            <span>
              {e.title}
              {e.check && <span className="chip event-secret">Secret</span>}
              <br />
              <span className="muted small">
                {describeWhen(campaign, scene, e)}. {describeEvent(campaign, e)}.
              </span>
            </span>
            <button className="btn" aria-label={`Set off ${e.title}`} onClick={() => onFire(scene.id, e.id)}>
              {e.check ? "Ask" : "Go"}
            </button>
          </li>
        ))}
      </ul>
      {done.length > 0 && (
        <details>
          <summary className="muted small">
            {done.length} done{done.some((e) => e.state === "missed") ? `, ${done.filter((e) => e.state === "missed").length} missed` : ""}
          </summary>
          <ul className="rows">
            {done.map((e) => (
              <li key={e.id} className="resource">
                {e.title} <span className="muted small">{e.state === "missed" ? "missed" : "done"}</span>
              </li>
            ))}
          </ul>
          <button className="btn btn-quiet" onClick={() => update((c) => ({ ...c, ...resetEvents(c, scene.id) }))}>
            Start this scene's events over
          </button>
        </details>
      )}
    </div>
  );
}

// ---------- Prepare: planning events ----------

const blankEvent = (): SceneEvent => ({ id: newId(), title: "", do: { kind: "narrate", text: "" }, when: { kind: "tap" } });

/** The events part of a scene's form. */
export function EventsEditor({ campaign, events, onChange }: { campaign: StudioCampaign; events: SceneEvent[]; onChange: (events: SceneEvent[]) => void }) {
  const [editing, setEditing] = useState<SceneEvent | null>(null);
  const move = (i: number, by: -1 | 1) => {
    const next = [...events];
    const [e] = next.splice(i, 1);
    next.splice(i + by, 0, e!);
    onChange(next);
  };
  const sceneLike = { events } as Scene;
  return (
    <fieldset className="scene-picks events-editor">
      <legend>Events</legend>
      <p className="muted small" style={{ marginTop: 0 }}>
        What happens in this scene, and what sets it off: your tap, the scene beginning, another event, or the party reaching a spot on the map.
      </p>
      {events.length > 0 && (
        <ol className="rows" aria-label="Events">
          {events.map((e, i) => (
            <li key={e.id} className="resource spread">
              <span>
                {e.title}
                {e.check && <span className="chip event-secret">Secret: {e.check.what}, DC {e.check.dc}</span>}
                <br />
                <span className="muted small">
                  {describeWhen(campaign, sceneLike, e)}. {describeEvent(campaign, e)}.
                </span>
              </span>
              <span className="row" style={{ gap: 4 }}>
                <button type="button" className="btn btn-quiet" aria-label={`Move ${e.title} earlier`} disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button type="button" className="btn btn-quiet" aria-label={`Move ${e.title} later`} disabled={i === events.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button type="button" className="btn" aria-label={`Edit ${e.title}`} onClick={() => setEditing(e)}>
                  Edit
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      {editing ? (
        <EventForm
          campaign={campaign}
          draft={editing}
          others={events.filter((e) => e.id !== editing.id)}
          isNew={!events.some((e) => e.id === editing.id)}
          onDraft={setEditing}
          onSave={(e) => {
            onChange(events.some((x) => x.id === e.id) ? events.map((x) => (x.id === e.id ? e : x)) : [...events, e]);
            setEditing(null);
          }}
          onRemove={() => {
            // Events waiting on this one now wait for your tap instead.
            onChange(events.filter((x) => x.id !== editing.id).map((x) => (x.when.kind === "after" && x.when.eventId === editing.id ? { ...x, when: { kind: "tap" } } : x)));
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        events.length < EVENTS_PER_SCENE_MAX && (
          <button type="button" className="btn" onClick={() => setEditing(blankEvent())}>
            Add an event
          </button>
        )
      )}
    </fieldset>
  );
}

function EventForm({
  campaign,
  draft,
  others,
  isNew,
  onDraft,
  onSave,
  onRemove,
  onCancel,
}: {
  campaign: StudioCampaign;
  draft: SceneEvent;
  others: SceneEvent[];
  isNew: boolean;
  onDraft: (e: SceneEvent) => void;
  onSave: (e: SceneEvent) => void;
  onRemove: () => void;
  onCancel: () => void;
}) {
  const maps = campaign.maps ?? [];
  const set = (patch: Partial<SceneEvent>) => onDraft({ ...draft, ...patch });
  const setDo = (d: EventDo) => set({ do: d });
  const setWhen = (w: EventWhen) => set({ when: w });
  const firstOf = (kind: EventKind): EventDo => {
    switch (kind) {
      case "narrate":
        return { kind, text: "" };
      case "handout":
        return { kind, handoutId: campaign.handouts?.[0]?.id ?? "" };
      case "entry":
        return { kind, entryId: campaign.world?.[0]?.id ?? "" };
      case "map":
        return { kind, mapId: maps[0]?.id ?? "" };
      case "fight":
        return { kind, encounterId: campaign.encounters?.[0]?.id ?? "" };
      case "token": {
        const m = maps.find((x) => x.tokens.some((t) => t.hidden)) ?? maps[0];
        return { kind, mapId: m?.id ?? "", tokenId: (m?.tokens.find((t) => t.hidden) ?? m?.tokens[0])?.id ?? "" };
      }
      case "sound":
        return { kind, soundId: campaign.sounds?.[0]?.id ?? "" };
      case "door": {
        const m = maps.find((x) => (x.doors ?? []).length) ?? maps[0];
        return { kind, mapId: m?.id ?? "", index: m?.doors?.[0]?.index ?? -1, to: "open" };
      }
    }
  };
  const d = draft.do;
  const w = draft.when;
  const whenMap = w.kind === "enter" ? maps.find((m) => m.id === w.mapId) : undefined;
  const target = d.kind === "narrate" ? d.text.trim() : d.kind === "handout" ? d.handoutId : d.kind === "entry" ? d.entryId : d.kind === "map" ? d.mapId : d.kind === "fight" ? d.encounterId : d.kind === "token" ? d.tokenId : d.kind === "door" ? (d.index >= 0 ? "door" : "") : d.soundId;
  const ok = Boolean(draft.title.trim() && target && (w.kind !== "enter" || whenMap) && (w.kind !== "after" || others.some((o) => o.id === w.eventId)));
  const select = (label: string, value: string, options: { id: string; name: string }[], onPick: (id: string) => void, none: string) =>
    options.length ? (
      <label className="field">
        <span>{label}</span>
        <select className="input" value={value} onChange={(e) => onPick(e.target.value)}>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
    ) : (
      <p className="notice small">{none}</p>
    );
  return (
    <div className="event-form stack" role="group" aria-label={isNew ? "New event" : `Event: ${draft.title}`}>
      <label className="field">
        <span>Event name</span>
        <input className="input" value={draft.title} maxLength={EVENT_TITLE_MAX} onChange={(e) => set({ title: e.target.value })} placeholder="The bell tolls" />
      </label>
      <label className="field">
        <span>What happens</span>
        <select className="input" value={d.kind} onChange={(e) => setDo(firstOf(e.target.value as EventKind))}>
          {EVENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_NAMES[k]}
            </option>
          ))}
        </select>
      </label>
      {d.kind === "narrate" && (
        <label className="field">
          <span>Words to read, in the chat as narration</span>
          <textarea className="input" rows={3} value={d.text} maxLength={EVENT_TEXT_MAX} onChange={(e) => setDo({ kind: "narrate", text: e.target.value })} placeholder="Far out on the water, a bell tolls three times." />
        </label>
      )}
      {d.kind === "handout" && select("Handout", d.handoutId, (campaign.handouts ?? []).map((h) => ({ id: h.id, name: h.title })), (handoutId) => setDo({ kind: "handout", handoutId }), "Write a handout first, under Handouts.")}
      {d.kind === "entry" && select("World page", d.entryId, (campaign.world ?? []).map((x) => ({ id: x.id, name: x.title })), (entryId) => setDo({ kind: "entry", entryId }), "Write a world page first, under World.")}
      {d.kind === "map" && select("Map", d.mapId, maps.map((m) => ({ id: m.id, name: m.name })), (mapId) => setDo({ kind: "map", mapId }), "Add a map first, under Maps.")}
      {d.kind === "fight" && select("Fight", d.encounterId, (campaign.encounters ?? []).map((x) => ({ id: x.id, name: x.name })), (encounterId) => setDo({ kind: "fight", encounterId }), "Prepare a fight first, under Encounters.")}
      {d.kind === "token" && (
        <>
          {select("On the map", d.mapId, maps.map((m) => ({ id: m.id, name: m.name })), (mapId) => setDo({ kind: "token", mapId, tokenId: maps.find((m) => m.id === mapId)?.tokens[0]?.id ?? "" }), "Add a map first, under Maps.")}
          {select(
            "Token",
            d.tokenId,
            (maps.find((m) => m.id === d.mapId)?.tokens ?? []).filter((t) => !t.memberId).map((t) => ({ id: t.id, name: `${t.name}${t.hidden ? " (hidden now)" : ""}` })),
            (tokenId) => setDo({ ...d, tokenId }),
            "That map has no creature tokens yet.",
          )}
        </>
      )}
      {d.kind === "door" && (
        <>
          {select("On the map", d.mapId, maps.map((m) => ({ id: m.id, name: m.name })), (mapId) => setDo({ ...d, mapId, index: maps.find((m) => m.id === mapId)?.doors?.[0]?.index ?? -1 }), "Add a map first, under Maps.")}
          {(() => {
            const m = maps.find((x) => x.id === d.mapId);
            return select(
              "Door",
              String(d.index),
              (m?.doors ?? []).map((x) => ({ id: String(x.index), name: `${(x.index % columns(m!)) + 1} across, ${Math.floor(x.index / columns(m!)) + 1} down${x.locked ? " (locked now)" : ""}` })),
              (index) => setDo({ ...d, index: Number(index) }),
              "That map has no doors yet: add them with the Doors tool.",
            );
          })()}
          <label className="field">
            <span>Do</span>
            <select className="input" value={d.to} onChange={(e) => setDo({ ...d, to: e.target.value as "open" | "close" | "unlock" | "lock" })}>
              <option value="open">Open it</option>
              <option value="close">Close it</option>
              <option value="unlock">Unlock it</option>
              <option value="lock">Lock it</option>
            </select>
          </label>
        </>
      )}
      {d.kind === "sound" && select("Sound", d.soundId, (campaign.sounds ?? []).map((s) => ({ id: s.id, name: s.name })), (soundId) => setDo({ kind: "sound", soundId }), "Add a sound first, in Play's Sound tab.")}
      <label className="field">
        <span>When</span>
        <select
          className="input"
          value={w.kind}
          onChange={(e) => {
            const k = e.target.value as EventWhen["kind"];
            setWhen(
              k === "after"
                ? { kind: "after", eventId: others[0]?.id ?? "", seconds: 0 }
                : k === "enter"
                  ? { kind: "enter", mapId: maps[0]?.id ?? "", x: 0, y: 0, reach: 1 }
                  : k === "time"
                    ? { kind: "time", minutes: clockOf(campaign).minutes + 60 }
                    : { kind: k },
            );
          }}
        >
          <option value="tap">When you tap it</option>
          <option value="start">When the scene begins</option>
          {others.length > 0 && <option value="after">After another event</option>}
          {maps.length > 0 && <option value="enter">When the party reaches a spot</option>}
          <option value="time">When the game clock reaches a time</option>
        </select>
      </label>
      {w.kind === "after" && (
        <div className="row" style={{ alignItems: "end" }}>
          {select("After", w.eventId, others.map((o) => ({ id: o.id, name: o.title })), (eventId) => setWhen({ ...w, eventId }), "")}
          <label className="field" style={{ width: 140 }}>
            <span>Seconds later</span>
            <input className="input" inputMode="numeric" value={String(w.seconds)} onChange={(e) => setWhen({ ...w, seconds: Math.max(0, Math.min(EVENT_DELAY_MAX, Math.round(Number(e.target.value)) || 0)) })} />
          </label>
        </div>
      )}
      {w.kind === "enter" && (
        <div className="row" style={{ alignItems: "end" }}>
          {select("Map", w.mapId, maps.map((m) => ({ id: m.id, name: m.name })), (mapId) => setWhen({ ...w, mapId, x: 0, y: 0 }), "")}
          <label className="field" style={{ width: 110 }}>
            <span>Square across</span>
            <input className="input" inputMode="numeric" value={String(w.x + 1)} onChange={(e) => setWhen({ ...w, x: Math.max(0, Math.min(whenMap ? columns(whenMap) - 1 : 999, (Math.round(Number(e.target.value)) || 1) - 1)) })} />
          </label>
          <label className="field" style={{ width: 110 }}>
            <span>Square down</span>
            <input className="input" inputMode="numeric" value={String(w.y + 1)} onChange={(e) => setWhen({ ...w, y: Math.max(0, Math.min(whenMap ? rows(whenMap) - 1 : 999, (Math.round(Number(e.target.value)) || 1) - 1)) })} />
          </label>
          <label className="field" style={{ width: 160 }}>
            <span>How close</span>
            <select className="input" value={w.reach} onChange={(e) => setWhen({ ...w, reach: Number(e.target.value) })}>
              {REACH.map(([n, label]) => (
                <option key={n} value={n}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {w.kind === "time" && (
        <div className="row" style={{ alignItems: "end" }}>
          <label className="field" style={{ width: 90 }}>
            <span>Day</span>
            <input className="input" inputMode="numeric" value={String(Math.floor(w.minutes / DAY) + 1)} onChange={(e) => setWhen({ kind: "time", minutes: (Math.max(1, Math.round(Number(e.target.value)) || 1) - 1) * DAY + (w.minutes % DAY) })} />
          </label>
          <label className="field" style={{ width: 90 }}>
            <span>Hour (0–23)</span>
            <input className="input" inputMode="numeric" value={String(Math.floor((w.minutes % DAY) / 60))} onChange={(e) => setWhen({ kind: "time", minutes: Math.floor(w.minutes / DAY) * DAY + Math.max(0, Math.min(23, Math.round(Number(e.target.value)) || 0)) * 60 + (w.minutes % 60) })} />
          </label>
          <label className="field" style={{ width: 90 }}>
            <span>Minute</span>
            <input className="input" inputMode="numeric" value={String(w.minutes % 60)} onChange={(e) => setWhen({ kind: "time", minutes: w.minutes - (w.minutes % 60) + Math.max(0, Math.min(59, Math.round(Number(e.target.value)) || 0)) })} />
          </label>
        </div>
      )}
      {w.kind === "enter" && <p className="muted small">Squares count from 1 at the top left. When any party token comes that close, the event goes off.</p>}
      <label className="row" style={{ alignItems: "center", gap: 8, minHeight: 44 }}>
        <input type="checkbox" checked={Boolean(draft.check)} onChange={(e) => set({ check: e.target.checked ? { what: "Wisdom (Perception)", dc: 13 } : undefined })} />
        <span>A secret: it happens only if the party finds it</span>
      </label>
      {draft.check && (
        <div className="row" style={{ alignItems: "end" }}>
          <label className="field" style={{ flex: 1, minWidth: 180 }}>
            <span>Check to ask for</span>
            <input className="input" value={draft.check.what} maxLength={60} onChange={(e) => set({ check: { ...draft.check!, what: e.target.value } })} />
          </label>
          <label className="field" style={{ width: 90 }}>
            <span>DC</span>
            <input className="input" inputMode="numeric" value={String(draft.check.dc)} onChange={(e) => set({ check: { ...draft.check!, dc: Math.max(1, Math.min(40, Math.round(Number(e.target.value)) || 10)) } })} />
          </label>
        </div>
      )}
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={!ok} onClick={() => onSave({ ...draft, title: draft.title.trim() })}>
          {isNew ? "Add event" : "Save event"}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        {!isNew && (
          <button type="button" className="btn btn-quiet" onClick={onRemove}>
            Remove event
          </button>
        )}
      </div>
    </div>
  );
}
