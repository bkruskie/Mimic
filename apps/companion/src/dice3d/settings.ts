/**
 * 3D dice settings, for this device like the theme: whether rolls tumble on screen, and the dice's colours.
 * Stored in localStorage; the sheet and the studio share them.
 */
import { useSyncExternalStore } from "react";
import type { RollResult } from "@mimicbox/dice";
import { diceToShow } from "./faces";

export interface DiceLook {
  die: string;
  ink: string;
}

export const DICE_PRESETS: ({ id: string; label: string } & DiceLook)[] = [
  { id: "ivory", label: "Ivory", die: "#efe6d2", ink: "#1c1a1e" },
  { id: "obsidian", label: "Obsidian", die: "#1f1b24", ink: "#d9ac4a" },
  { id: "ruby", label: "Ruby", die: "#9e1b34", ink: "#ffffff" },
  { id: "sapphire", label: "Sapphire", die: "#1d4f9a", ink: "#c8d0da" },
  { id: "emerald", label: "Emerald", die: "#17704a", ink: "#d9ac4a" },
];
const DEFAULT_LOOK: DiceLook = { die: DICE_PRESETS[0]!.die, ink: DICE_PRESETS[0]!.ink };

const SHOW_KEY = "mimicbox:dice-3d";
const LOOK_KEY = "mimicbox:dice-colours";
const HEX = /^#[0-9a-f]{6}$/i;

export interface DiceSettings {
  show: boolean;
  look: DiceLook;
  /** The preset these colours match, or null for the person's own. */
  preset: string | null;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

/** Reads stored colours, falling back to ivory for anything missing or malformed. */
export function parseLook(raw: string | null): DiceLook {
  if (!raw) return DEFAULT_LOOK;
  try {
    const v = JSON.parse(raw) as Partial<DiceLook>;
    if (typeof v.die === "string" && typeof v.ink === "string" && HEX.test(v.die) && HEX.test(v.ink)) return { die: v.die.toLowerCase(), ink: v.ink.toLowerCase() };
  } catch {
    // Fall through to the default.
  }
  return DEFAULT_LOOK;
}

export const presetOf = (look: DiceLook) => DICE_PRESETS.find((p) => p.die === look.die && p.ink === look.ink)?.id ?? null;

let cache: { key: string; value: DiceSettings } | null = null;
export function diceSettings(): DiceSettings {
  const show = read(SHOW_KEY);
  const look = read(LOOK_KEY);
  const key = `${show}|${look}`;
  if (cache?.key !== key) {
    const parsed = parseLook(look);
    cache = { key, value: { show: show !== "off", look: parsed, preset: presetOf(parsed) } };
  }
  return cache.value;
}

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function setShowDice(show: boolean) {
  write(SHOW_KEY, show ? null : "off");
  notify();
}

export function setDiceLook(look: DiceLook) {
  if (!HEX.test(look.die) || !HEX.test(look.ink)) return;
  const next = { die: look.die.toLowerCase(), ink: look.ink.toLowerCase() };
  write(LOOK_KEY, presetOf(next) === "ivory" ? null : JSON.stringify(next));
  notify();
}

export function useDiceSettings(): DiceSettings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      const onStorage = (e: StorageEvent) => (e.key === SHOW_KEY || e.key === LOOK_KEY) && l();
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(l);
        window.removeEventListener("storage", onStorage);
      };
    },
    diceSettings,
    diceSettings,
  );
}

let webgl: boolean | null = null;
/** Whether this browser can draw WebGL. Asked once; the test context is released straight away. */
export function hasWebGL(): boolean {
  if (webgl !== null) return webgl;
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext | null;
    webgl = Boolean(gl);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webgl = false;
  }
  return webgl;
}

const reducedMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** Whether this roll should tumble on screen: the setting is on, motion is welcome, WebGL works and a die can be drawn. */
export function shouldTumble(result: RollResult): boolean {
  return diceSettings().show && !reducedMotion() && diceToShow(result).length > 0 && hasWebGL();
}
