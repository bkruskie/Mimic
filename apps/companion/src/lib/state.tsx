/**
 * App-wide state: the vault, the content pack, the character being viewed, and the roll drawer.
 * Characters autosave to the vault a moment after every change.
 */
import { describeRoll, roll as rollDice, type RollResult } from "@mimicbox/dice";
import { shouldTumble } from "../dice3d/settings";
import { Vault, requestPersistence, type RollEntry, type RollSentTo, type StorageStatus, type VaultEntry } from "@mimicbox/local-store";
import { derive, newId, srdContent, type Character, type Content, type DerivedSheet } from "@mimicbox/ruleset-dnd5e";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export const content: Content = srdContent;

export function summaryFor(c: Character): string {
  try {
    const s = derive(c, content);
    return `${s.classSummary}, ${s.speciesName}`;
  } catch {
    return "Needs attention";
  }
}

export interface RollRequest {
  label: string;
  expression: string;
  /** In a game: who the roll goes to, kept in the history beside it. */
  sentTo?: RollSentTo;
}

export interface ShownRoll {
  label: string;
  result: RollResult;
  breakdown: string;
  flag?: "crit" | "fumble";
  sentTo?: RollSentTo;
}

interface AppState {
  vault: Vault | null;
  vaultError: string | null;
  entries: VaultEntry[];
  refresh: () => Promise<void>;
  storage: StorageStatus | null;
  toast: (message: string) => void;
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [vault, setVault] = useState<Vault | null>(null);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    Vault.open()
      .then(async (v) => {
        if (!alive) return;
        setVault(v);
        setEntries(await v.list());
      })
      .catch((e: Error) => setVaultError(e.message));
    requestPersistence()
      .then(setStorage)
      .catch(() => setStorage(null));
    return () => {
      alive = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (vault) setEntries(await vault.list());
  }, [vault]);

  const toast = useCallback((message: string) => {
    setToastText(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastText(null), 2600);
  }, []);

  const value = useMemo(() => ({ vault, vaultError, entries, refresh, storage, toast }), [vault, vaultError, entries, refresh, storage, toast]);
  return (
    <AppContext.Provider value={value}>
      {children}
      {toastText && (
        <div className="toast" role="status">
          {toastText}
        </div>
      )}
    </AppContext.Provider>
  );
}

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider.");
  return ctx;
}

/**
 * Unsaved changes are copied to localStorage when the page is hidden, because that write is synchronous and
 * survives a reload or a closed tab; the IndexedDB write that follows may not finish in time.
 */
const backupKey = (id: string) => `mimicbox:unsaved:${id}`;
function readBackup(id: string): Character | null {
  try {
    const raw = localStorage.getItem(backupKey(id));
    return raw ? (JSON.parse(raw) as Character) : null;
  } catch {
    return null;
  }
}
function writeBackup(c: Character): void {
  try {
    localStorage.setItem(backupKey(c.id), JSON.stringify(c));
  } catch {
    // Storage full or blocked: the IndexedDB save still runs.
  }
}
function clearBackup(id: string): void {
  try {
    localStorage.removeItem(backupKey(id));
  } catch {
    // Nothing to clear.
  }
}

/** Loads one character, derives its sheet, and saves every change after a short pause. */
export function useCharacter(id: string) {
  const { vault, refresh } = useApp();
  const [character, setCharacter] = useState<Character | null>(null);
  const [missing, setMissing] = useState(false);
  const saveTimer = useRef<number | undefined>(undefined);
  const pending = useRef<Character | null>(null);

  useEffect(() => {
    if (!vault) return;
    vault.get<Character>(id).then(async (entry) => {
      if (!entry) {
        clearBackup(id);
        setMissing(true);
        return;
      }
      const backup = readBackup(id);
      if (backup && backup.id === id) {
        // The last session closed before its final save finished: keep the newer copy.
        await vault.put(backup, summaryFor(backup));
        clearBackup(id);
        setCharacter(backup);
        void refresh();
      } else setCharacter(entry.doc);
    });
  }, [vault, id]);

  const flush = useCallback(async () => {
    const c = pending.current;
    if (!c || !vault) return;
    pending.current = null;
    await vault.put(c, summaryFor(c));
    if (!pending.current) clearBackup(c.id);
    await refresh();
  }, [vault, refresh]);

  useEffect(() => {
    const onHide = () => {
      if (pending.current) writeBackup(pending.current);
      void flush();
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  const update = useCallback(
    (next: Character | ((c: Character) => Character)) => {
      setCharacter((prev) => {
        if (!prev) return prev;
        const value = typeof next === "function" ? next(prev) : next;
        pending.current = value;
        window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => void flush(), 400);
        return value;
      });
    },
    [flush],
  );

  const sheet: DerivedSheet | null = useMemo(() => (character ? derive(character, content) : null), [character]);
  return { character, sheet, update, missing };
}

/** Rolls dice, records the roll in the character's history, and returns it for display. */
export function useRoller(characterId: string | null) {
  const { vault } = useApp();
  const [shown, setShown] = useState<ShownRoll | null>(null);
  // A roll still tumbling as 3D dice: it is made and saved, and shows once the dice settle.
  const [tumbling, setTumbling] = useState<RollResult | null>(null);
  const [history, setHistory] = useState<RollEntry[]>([]);

  const loadHistory = useCallback(async () => {
    if (vault && characterId) setHistory(await vault.rolls(characterId, 30));
  }, [vault, characterId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const roll = useCallback(
    async (req: RollRequest) => {
      const result = rollDice(req.expression);
      const flag = result.naturalD20 === 20 ? "crit" : result.naturalD20 === 1 ? "fumble" : undefined;
      const shownRoll: ShownRoll = { label: req.label, result, breakdown: describeRoll(result), ...(flag ? { flag } : {}), ...(req.sentTo ? { sentTo: req.sentTo } : {}) };
      setShown(shownRoll);
      setTumbling(shouldTumble(result) ? result : null);
      if (vault && characterId) {
        const entry: RollEntry = {
          id: newId(),
          characterId,
          at: result.rolledAt,
          label: req.label,
          expression: req.expression,
          total: result.total,
          breakdown: shownRoll.breakdown,
          ...(flag ? { flag } : {}),
          ...(req.sentTo ? { sentTo: req.sentTo } : {}),
        };
        await vault.addRoll(entry);
        await loadHistory();
      }
      return shownRoll;
    },
    [vault, characterId, loadHistory],
  );

  const endTumble = useCallback(() => setTumbling(null), []);
  return { roll, shown, close: () => setShown(null), history, reopen: setShown, tumbling, endTumble };
}
