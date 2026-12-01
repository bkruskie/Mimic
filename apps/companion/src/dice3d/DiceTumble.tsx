/**
 * The dice overlay: rolls tumble over the current screen for about a second and a half, then `onDone` lets the
 * result show as before. The roll is already made and saved before this appears; the overlay only delays its
 * display, so a tap, a key, a slow load or any failure simply ends it early.
 */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { RollResult } from "@mimicbox/dice";
import { diceToShow } from "./faces";
import { diceSettings } from "./settings";

/** If three.js and the models take longer than this to arrive, the result shows without them. */
const LOAD_LIMIT_MS = 2500;

export function DiceTumble({ result, onDone }: { result: RollResult; onDone: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const finished = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;
  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    done.current();
  };

  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    let hold: number | undefined;
    const giveUp = window.setTimeout(finish, LOAD_LIMIT_MS);
    import("./scene")
      .then(async ({ rollScene, TUMBLE_MS, HOLD_MS }) => {
        if (cancelled || !host.current) return;
        const end = await rollScene(host.current, diceToShow(result), diceSettings().look);
        if (cancelled) return end();
        stop = end;
        window.clearTimeout(giveUp);
        hold = window.setTimeout(finish, TUMBLE_MS + HOLD_MS);
      })
      .catch(finish);
    // Any key ends it, and Escape goes no further, so it doesn't also close what is underneath.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab" || e.key === "Shift") return;
      e.preventDefault();
      e.stopPropagation();
      finish();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      cancelled = true;
      window.clearTimeout(giveUp);
      window.clearTimeout(hold);
      window.removeEventListener("keydown", onKey, true);
      stop?.();
    };
  }, [result]); // One tumble per roll.

  // On the page itself, so no panel's own layout can clip or shift it.
  return createPortal(<div className="dice-tumble" ref={host} aria-hidden="true" onPointerDown={finish} />, document.body);
}
