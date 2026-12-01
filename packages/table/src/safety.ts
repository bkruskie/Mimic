/**
 * Safety tools (ADR 0010): the table's lines (never in the game) and veils (happen off screen), shown to players in
 * their panel, and the X-card. A player taps the X-card and the DM's side is told at once that someone has, with no
 * name: the host keeps only when, never who. The DM changes course, no questions asked.
 */
import type { HostCampaign } from "./host.js";

export const SAFETY_TEXT_MAX = 2000;

export interface Safety {
  /** Never in the game. */
  lines: string;
  /** Can happen, off screen. */
  veils: string;
  /** Players can tap the X-card. On unless the DM turns it off. */
  xcard: boolean;
}

export const NO_SAFETY: Safety = { lines: "", veils: "", xcard: true };

export const safetyOf = (c: Pick<HostCampaign, "safety">): Safety => ({ ...NO_SAFETY, ...(c.safety ?? {}) });

/** The DM's safety tools, tidied. */
export function setSafety(c: HostCampaign, s: Partial<Safety>): HostCampaign {
  const now = safetyOf(c);
  const text = (x: unknown, fallback: string) => (typeof x === "string" ? x.trim().slice(0, SAFETY_TEXT_MAX) : fallback);
  return { ...c, safety: { lines: text(s.lines, now.lines), veils: text(s.veils, now.veils), xcard: typeof s.xcard === "boolean" ? s.xcard : now.xcard }, updatedAt: new Date().toISOString() };
}

/** Someone tapped the X-card: only the time is kept. Null when the DM has turned it off. */
export function tapXCard(c: HostCampaign, at = new Date().toISOString()): HostCampaign | null {
  return safetyOf(c).xcard ? { ...c, xcardAt: at, updatedAt: at } : null;
}

/** A backup's safety tools, checked. */
export function readSafety(raw: unknown): Safety | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const text = (x: unknown) => (typeof x === "string" ? x.trim().slice(0, SAFETY_TEXT_MAX) : "");
  return { lines: text(r.lines), veils: text(r.veils), xcard: r.xcard !== false };
}
