/**
 * One place for the DM's side to tumble dice from: the dice box, stat block attacks and damage, and /r in the chat all
 * call `tumbleDice`, and the one `TumbleHost` on the screen shows the newest roll. Settings, reduced motion and a
 * missing WebGL decide whether anything tumbles at all (shouldTumble).
 */
import type { RollResult } from "@mimicbox/dice";
import { useEffect, useState } from "react";
import { DiceTumble } from "./DiceTumble";
import { shouldTumble } from "./settings";

let show: ((r: RollResult) => void) | null = null;

/** Tumbles a roll that is already made and logged, if dice are to be shown on this device. */
export function tumbleDice(result: RollResult): void {
  if (show && shouldTumble(result)) show(result);
}

/** Mount once per screen. */
export function TumbleHost() {
  const [result, setResult] = useState<RollResult | null>(null);
  useEffect(() => {
    show = setResult;
    return () => {
      if (show === setResult) show = null;
    };
  }, []);
  return result ? <DiceTumble result={result} onDone={() => setResult(null)} /> : null;
}
