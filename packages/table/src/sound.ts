/**
 * The DM's ambient sound, heard by remote players. The DM's computer mixes whatever is playing into one live audio
 * stream and sends it over each player's WebRTC connection, so sound files never leave that computer and a player
 * who joins late hears what is playing now. These are the pure parts: who gets the stream, and the player's
 * settings for hearing it.
 */

export interface SoundAudience {
  /** The DM chose "Play for remote players too". */
  enabled: boolean;
  /** Something is playing, or still fading out. */
  audible: boolean;
  /** Device identities connected now. */
  connected: Iterable<string>;
  /** Party members by device identity: only players the DM let in hear anything. */
  members: Readonly<Record<string, unknown>>;
  /** Devices on the local-network link, which carries no streams (ADR 0006). */
  local: ReadonlySet<string>;
}

/** The players who should be receiving the DM's sound right now, sorted. */
export function soundListeners(a: SoundAudience): string[] {
  if (!a.enabled || !a.audible) return [];
  return [...new Set(a.connected)].filter((u) => Object.hasOwn(a.members, u) && !a.local.has(u)).sort();
}

/** What to change to go from the players receiving the stream to the players who should. */
export function streamChanges(current: Iterable<string>, wanted: Iterable<string>): { add: string[]; remove: string[] } {
  const now = new Set(current);
  const next = new Set(wanted);
  return { add: [...next].filter((u) => !now.has(u)), remove: [...now].filter((u) => !next.has(u)) };
}

/** A player's choice about the DM's sound, remembered on their device. */
export interface HearingSettings {
  /** The player chose to hear it. Off until they tap, so nothing plays unasked. */
  hear: boolean;
  /** 0 to 1. */
  volume: number;
}

export const DEFAULT_HEARING: HearingSettings = { hear: false, volume: 0.8 };

/** Reads stored settings, falling back to the defaults for anything missing or damaged. */
export function readHearing(raw: unknown): HearingSettings {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return { ...DEFAULT_HEARING };
    }
  }
  if (!value || typeof value !== "object") return { ...DEFAULT_HEARING };
  const v = value as Record<string, unknown>;
  const volume = typeof v.volume === "number" && Number.isFinite(v.volume) ? Math.min(1, Math.max(0, v.volume)) : DEFAULT_HEARING.volume;
  return { hear: v.hear === true, volume };
}
