/**
 * Play → Sound: ambient sound the DM adds (rain, a tavern, a battle theme) and plays from this computer, through
 * its speakers or the TV it's plugged into. Several can play at once, each looping at its own volume, and each
 * fades in and out. Sound files stay on this computer: they aren't sent to players or put in backups.
 */
import { newId } from "@mimicbox/ruleset-dnd5e";
import { useRef, useState, useSyncExternalStore } from "react";
import { deleteSound, loadSound, saveSound, type SoundTrack, type StudioCampaign } from "./store";

type Update = (fn: (c: StudioCampaign) => StudioCampaign) => void;

/** Largest sound file accepted. */
const SOUND_MAX_BYTES = 40 * 1024 * 1024;
const FADE_MS = 1500;

/** The sounds playing on this page, shared by every view of them. */
const mixer = (() => {
  const playing = new Map<string, { audio: HTMLAudioElement; url: string; target: number; timer: number }>();
  const listeners = new Set<() => void>();
  let master = 1;
  let snapshot: ReadonlySet<string> = new Set();
  const changed = () => {
    snapshot = new Set(playing.keys());
    listeners.forEach((l) => l());
  };
  const fade = (id: string, to: number, then?: () => void) => {
    const p = playing.get(id);
    if (!p) return;
    window.clearInterval(p.timer);
    const from = p.audio.volume;
    const start = performance.now();
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    p.timer = window.setInterval(() => {
      const t = reduce ? 1 : Math.min(1, (performance.now() - start) / FADE_MS);
      p.audio.volume = Math.max(0, Math.min(1, from + (to - from) * t));
      if (t >= 1) {
        window.clearInterval(p.timer);
        then?.();
      }
    }, 50);
  };
  const stop = (id: string) => {
    const p = playing.get(id);
    if (!p) return;
    playing.delete(id);
    changed();
    const { audio, url } = p;
    playing.set(`stopping:${id}`, p);
    fade(`stopping:${id}`, 0, () => {
      audio.pause();
      URL.revokeObjectURL(url);
      playing.delete(`stopping:${id}`);
    });
  };
  return {
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    playingIds: () => snapshot,
    async play(track: SoundTrack): Promise<void> {
      if (playing.has(track.id)) return;
      const blob = await loadSound(track.id);
      if (!blob) throw new Error(`The sound file for ${track.name} isn't on this computer any more.`);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.loop = track.loop;
      audio.volume = 0;
      audio.onended = () => {
        if (!audio.loop) {
          playing.delete(track.id);
          URL.revokeObjectURL(url);
          changed();
        }
      };
      const target = track.volume * master;
      playing.set(track.id, { audio, url, target: track.volume, timer: 0 });
      changed();
      try {
        await audio.play();
      } catch (e) {
        playing.delete(track.id);
        URL.revokeObjectURL(url);
        changed();
        throw new Error(`The browser wouldn't play ${track.name}: ${(e as Error).message}`);
      }
      fade(track.id, target);
    },
    stop,
    stopAll() {
      for (const id of [...playing.keys()]) if (!id.startsWith("stopping:")) stop(id);
    },
    /** A track's own settings changed: follow them without restarting it. */
    retune(track: SoundTrack) {
      const p = playing.get(track.id);
      if (!p) return;
      p.audio.loop = track.loop;
      p.target = track.volume;
      window.clearInterval(p.timer);
      p.audio.volume = track.volume * master;
    },
    get master() {
      return master;
    },
    setMaster(v: number) {
      master = v;
      for (const [id, p] of playing) if (!id.startsWith("stopping:")) {
        window.clearInterval(p.timer);
        p.audio.volume = p.target * master;
      }
    },
  };
})();

/** Stops every sound, for leaving a campaign. */
export const stopAllSound = () => mixer.stopAll();

export function SoundPanel({ campaign, update }: { campaign: StudioCampaign; update: Update }) {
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
      {sounds.length > 0 && <p className="muted small">Sound files stay on this computer. Backups leave them out, so keep your own copies.</p>}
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
