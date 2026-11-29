/**
 * The sounds playing on the DM's page, shared by every view of them. Each sound file plays through its own gain
 * (its volume and fades) into one master gain (All sound), which goes to this computer's speakers and into a live
 * audio stream. The stream is what remote players hear when the DM chooses to send it (see useHost), so the files
 * themselves never leave this computer.
 */
import { loadSound, type SoundTrack } from "./store";

const FADE_MS = 1500;

interface Voice {
  audio: HTMLAudioElement;
  url: string;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  /** The track's own volume, before All sound. */
  target: number;
  timer: number;
}

const playing = new Map<string, Voice>();
const listeners = new Set<() => void>();
let master = 1;
let ctx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let out: MediaStreamAudioDestinationNode | null = null;
let ids: ReadonlySet<string> = new Set();
let audible = false;

const changed = () => {
  ids = new Set([...playing.keys()].filter((id) => !id.startsWith("stopping:")));
  audible = playing.size > 0;
  listeners.forEach((l) => l());
};

/** The audio graph, made on the first play (a tap, so the browser lets it start). */
function graph(): { ctx: AudioContext; masterGain: GainNode } {
  if (!ctx || !masterGain) {
    ctx = new AudioContext();
    masterGain = ctx.createGain();
    masterGain.gain.value = master;
    masterGain.connect(ctx.destination);
    out = ctx.createMediaStreamDestination();
    masterGain.connect(out);
  }
  return { ctx, masterGain };
}

const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** Moves a voice's gain to `to`, over the fade time unless reduced motion is asked for. */
function ramp(v: Voice, to: number, then?: () => void) {
  const { ctx } = graph();
  const g = v.gain.gain;
  const now = ctx.currentTime;
  const quick = reduceMotion();
  g.cancelScheduledValues(now);
  g.setValueAtTime(g.value, now);
  if (quick) g.setValueAtTime(to, now);
  else g.linearRampToValueAtTime(to, now + FADE_MS / 1000);
  window.clearTimeout(v.timer);
  if (then) v.timer = window.setTimeout(then, quick ? 0 : FADE_MS);
}

function release(v: Voice) {
  window.clearTimeout(v.timer);
  v.audio.pause();
  v.source.disconnect();
  v.gain.disconnect();
  URL.revokeObjectURL(v.url);
}

function stop(id: string) {
  const v = playing.get(id);
  if (!v) return;
  playing.delete(id);
  const key = `stopping:${id}:${Math.random()}`;
  playing.set(key, v);
  changed();
  ramp(v, 0, () => {
    release(v);
    playing.delete(key);
    changed();
  });
}

export const mixer = {
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  /** Tracks playing (not those fading out). */
  playingIds: () => ids,
  /** Whether anything can be heard, fading out included. */
  audible: () => audible,
  /** The mixed sound as one live stream, once anything has played on this page. */
  stream: (): MediaStream | null => out?.stream ?? null,
  async play(track: SoundTrack): Promise<void> {
    if (playing.has(track.id)) return;
    const { ctx, masterGain } = graph();
    void ctx.resume().catch(() => undefined);
    const blob = await loadSound(track.id);
    if (!blob) throw new Error(`The sound file for ${track.name} isn't on this computer any more.`);
    if (playing.has(track.id)) return;
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.loop = track.loop;
    const source = ctx.createMediaElementSource(audio);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(masterGain);
    const v: Voice = { audio, url, source, gain, target: track.volume, timer: 0 };
    audio.onended = () => {
      if (audio.loop || playing.get(track.id) !== v) return;
      playing.delete(track.id);
      release(v);
      changed();
    };
    playing.set(track.id, v);
    changed();
    try {
      await audio.play();
    } catch (e) {
      if (playing.get(track.id) === v) playing.delete(track.id);
      release(v);
      changed();
      throw new Error(`The browser wouldn't play ${track.name}: ${(e as Error).message}`);
    }
    ramp(v, track.volume);
  },
  stop,
  stopAll() {
    for (const id of [...playing.keys()]) if (!id.startsWith("stopping:")) stop(id);
  },
  /** A track's own settings changed: follow them without restarting it. */
  retune(track: SoundTrack) {
    const v = playing.get(track.id);
    if (!v) return;
    v.audio.loop = track.loop;
    v.target = track.volume;
    window.clearTimeout(v.timer);
    const g = v.gain.gain;
    g.cancelScheduledValues(graph().ctx.currentTime);
    g.value = track.volume;
  },
  get master() {
    return master;
  },
  setMaster(value: number) {
    master = value;
    if (masterGain) masterGain.gain.value = value;
  },
};
