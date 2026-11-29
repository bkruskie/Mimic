/**
 * Play → Sound: ambient sound the DM adds (rain, a tavern, a battle theme) and plays from this computer, through
 * its speakers or the TV it's plugged into. Several can play at once, each looping at its own volume, and each
 * fades in and out. Sound files stay on this computer: they aren't sent to players or put in backups. The DM can
 * also send what's playing to remote players, as one live audio stream (see mixer.ts and useHost).
 */
import { newId } from "@mimicbox/ruleset-dnd5e";
import { useRef, useState, useSyncExternalStore } from "react";
import { mixer } from "./mixer";
import { deleteSound, saveSound, type SoundTrack, type StudioCampaign } from "./store";

type Update = (fn: (c: StudioCampaign) => StudioCampaign) => void;

/** Largest sound file accepted. */
const SOUND_MAX_BYTES = 40 * 1024 * 1024;

/** Stops every sound, for leaving a campaign. */
export const stopAllSound = () => mixer.stopAll();

/** Sending the sound to players who joined over the internet. */
export interface RemoteSound {
  on: boolean;
  set: (on: boolean) => void;
  /** Players it is being sent to now (each still chooses whether to hear it). */
  listeners: number;
}

export function SoundPanel({ campaign, update, remote }: { campaign: StudioCampaign; update: Update; remote: RemoteSound }) {
  const sounds = campaign.sounds ?? [];
  const playing = useSyncExternalStore(mixer.subscribe, mixer.playingIds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [master, setMaster] = useState(mixer.master);
  const input = useRef<HTMLInputElement>(null);

  const set = (id: string, patch: Partial<SoundTrack>) => {
    const next = sounds.map((s) => (s.id === id ? { ...s, ...patch } : s));
    const track = next.find((s) => s.id === id);
    if (track) mixer.retune(track);
    update((c) => ({ ...c, sounds: (c.sounds ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  };

  return (
    <section className="section sound-panel" aria-label="Sound">
      <div className="spread">
        <h2>Sound</h2>
        {playing.size > 0 && (
          <button className="btn" onClick={() => mixer.stopAll()}>
            Stop all
          </button>
        )}
      </div>
      {sounds.length === 0 && <p className="muted small">Ambient sound and music, played from this computer: rain, a busy tavern, a battle theme. Several can play at once.</p>}
      {sounds.length > 0 && (
        <ul className="rows sound-list" aria-label="Sounds">
          {sounds.map((s) => (
            <SoundRow
              key={s.id}
              track={s}
              playing={playing.has(s.id)}
              onToggle={async () => {
                setError(null);
                if (playing.has(s.id)) mixer.stop(s.id);
                else await mixer.play(s).catch((e: Error) => setError(e.message));
              }}
              onChange={(patch) => set(s.id, patch)}
              onRemove={() => {
                mixer.stop(s.id);
                update((c) => ({ ...c, sounds: (c.sounds ?? []).filter((x) => x.id !== s.id) }));
                void deleteSound(s.id);
              }}
            />
          ))}
        </ul>
      )}
      <div className="row sound-foot">
        <button className="btn" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? "Adding…" : "Add sounds"}
        </button>
        {sounds.length > 0 && (
          <label className="row sound-master">
            <span className="muted small">All sound</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={master}
              aria-label="Volume of all sound"
              onChange={(e) => {
                setMaster(Number(e.target.value));
                mixer.setMaster(Number(e.target.value));
              }}
            />
          </label>
        )}
      </div>
      {sounds.length > 0 && (
        <div className="sound-remote">
          <label className="check">
            <input type="checkbox" checked={remote.on} onChange={(e) => remote.set(e.target.checked)} />
            Play for remote players too
          </label>
          <p className="muted small">
            {remote.on
              ? `Players who joined by invite link can hear what plays here${remote.listeners ? `; sending to ${remote.listeners === 1 ? "1 player" : `${remote.listeners} players`} now` : ""}. Each uses some of this computer's upload, about as much as a voice call. Players who joined on this network without internet don't hear it.`
              : "Sends what plays here to players who joined by invite link, as one live stream. Each player uses some of this computer's upload, about as much as a voice call."}
          </p>
          <p className="muted small">Sound files stay on this computer. Backups leave them out, so keep your own copies.</p>
        </div>
      )}
      {error && <p className="notice small">{error}</p>}
      <input
        ref={input}
        type="file"
        accept="audio/*"
        multiple
        aria-label="Sound files"
        hidden
        onChange={async (e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (!files.length) return;
          setBusy(true);
          setError(null);
          const added: SoundTrack[] = [];
          const problems: string[] = [];
          for (const f of files) {
            if (!f.type.startsWith("audio/")) problems.push(`${f.name} isn't a sound file`);
            else if (f.size > SOUND_MAX_BYTES) problems.push(`${f.name} is larger than 40 MB`);
            else {
              try {
                const id = newId();
                await saveSound(id, f);
                added.push({ id, name: f.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim().slice(0, 60) || "Sound", loop: true, volume: 0.7 });
              } catch (err) {
                problems.push((err as Error).message);
              }
            }
          }
          if (added.length) update((c) => ({ ...c, sounds: [...(c.sounds ?? []), ...added] }));
          if (problems.length) setError(`Not added: ${problems.join("; ")}. Use MP3, OGG, M4A or WAV files.`);
          setBusy(false);
        }}
      />
    </section>
  );
}

function SoundRow({ track, playing, onToggle, onChange, onRemove }: { track: SoundTrack; playing: boolean; onToggle: () => void; onChange: (p: Partial<SoundTrack>) => void; onRemove: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <li className={playing ? "resource sound-row playing" : "resource sound-row"}>
      <button className={playing ? "btn btn-primary sound-play" : "btn sound-play"} aria-pressed={playing} aria-label={`${playing ? "Stop" : "Play"} ${track.name}`} onClick={onToggle}>
        {playing ? "Stop" : "Play"}
      </button>
      <span className="sound-name">{track.name}</span>
      <input type="range" min={0} max={1} step={0.05} value={track.volume} aria-label={`Volume of ${track.name}`} onChange={(e) => onChange({ volume: Number(e.target.value) })} />
      <label className="check small">
        <input type="checkbox" checked={track.loop} onChange={(e) => onChange({ loop: e.target.checked })} />
        Loop
      </label>
      {confirm ? (
        <button className="btn btn-danger input-small" onClick={onRemove}>
          Remove it
        </button>
      ) : (
        <button className="btn btn-quiet input-small" aria-label={`Remove ${track.name}`} onClick={() => setConfirm(true)}>
          Remove
        </button>
      )}
    </li>
  );
}
