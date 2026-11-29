/**
 * The DM's library as React state: loaded from this computer, saved back, and kept in step across studio tabs.
 */
import { creatureMonster, mergeCreatures, type HomebrewCreature, type MonsterDef } from "@mimicbox/ruleset-dnd5e";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getLibrary, saveLibrary, type StudioLibrary } from "./store";

/** Studio tabs tell each other here when the library changes. */
export const LIBRARY_CHANNEL = "mimicbox-library";

export function announceLibrary() {
  if (!globalThis.BroadcastChannel) return;
  const channel = new BroadcastChannel(LIBRARY_CHANNEL);
  channel.postMessage({ t: "library-changed" });
  channel.close();
}

/** The library (null while loading), an error if it couldn't be read, and a way to save a new one. */
export function useLibrary(): { library: StudioLibrary | null; error: string | null; save: (l: StudioLibrary) => Promise<void>; reload: () => void } {
  const [library, setLibrary] = useState<StudioLibrary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    getLibrary().then(
      (l) => (setLibrary(l), setError(null)),
      (e: Error) => setError(`Your library couldn't be read. ${e.message}`),
    );
  }, []);
  useEffect(() => {
    reload();
    if (!globalThis.BroadcastChannel) return;
    const channel = new BroadcastChannel(LIBRARY_CHANNEL);
    channel.onmessage = () => reload();
    return () => channel.close();
  }, [reload]);
  const save = useCallback(async (l: StudioLibrary) => {
    await saveLibrary(l);
    setLibrary(l);
    announceLibrary();
  }, []);
  return { library, error, save, reload };
}

/**
 * The DM's own creatures as stat blocks, for the bestiary search: the library's, and any a campaign carries that
 * the library doesn't (from a backup made on another computer). The newer copy of each wins.
 */
export function useOwnMonsters(extra: readonly HomebrewCreature[] = []): MonsterDef[] {
  const { library } = useLibrary();
  return useMemo(() => mergeCreatures(library?.creatures ?? [], extra).map(creatureMonster).sort((a, b) => a.name.localeCompare(b.name)), [library, extra]);
}
