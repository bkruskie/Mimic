/**
 * The game clock: the time in the world, as the DM moves it on — ten minutes of searching, an hour on the
 * road, a long rest, the next morning. Days are numbered from 1 and hours run 0 to 23, so it fits any setting's
 * calendar. Players see it when the DM shows it. Moving it on can set off scene events planned for a time.
 */
import type { HostCampaign } from "./host.js";

export const DAY = 24 * 60;
/** As far as the clock goes: about 27 years of days. */
export const CLOCK_MAX = 10000 * DAY;

export interface GameClock {
  /** Minutes since midnight starting day 1. */
  minutes: number;
  /** Players see it. */
  shown: boolean;
}

export const clockOf = (c: Pick<HostCampaign, "clock">): GameClock => c.clock ?? { minutes: 8 * 60, shown: false };

/** The part of the day an hour falls in. */
export function partOfDay(minutes: number): string {
  const h = Math.floor((minutes % DAY) / 60);
  return h < 5 ? "night" : h < 7 ? "dawn" : h < 12 ? "morning" : h < 14 ? "midday" : h < 18 ? "afternoon" : h < 20 ? "dusk" : "night";
}

/** "Day 3, 2:05 pm (afternoon)". */
export function describeClock(minutes: number): string {
  const day = Math.floor(minutes / DAY) + 1;
  const m = minutes % DAY;
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, "0");
  return `Day ${day}, ${h % 12 || 12}:${mm} ${h < 12 ? "am" : "pm"} (${partOfDay(minutes)})`;
}

/** How long, in words: "10 minutes", "1 hour 30 minutes", "2 days". */
export function describeSpan(minutes: number): string {
  const d = Math.floor(minutes / DAY);
  const h = Math.floor((minutes % DAY) / 60);
  const m = minutes % 60;
  const part = (n: number, w: string) => (n ? `${n} ${w}${n === 1 ? "" : "s"}` : "");
  return [part(d, "day"), part(h, "hour"), part(m, "minute")].filter(Boolean).join(" ") || "no time";
}

const clamp = (n: number) => Math.max(0, Math.min(CLOCK_MAX, Math.round(n)));
const touch = (c: HostCampaign): HostCampaign => ({ ...c, updatedAt: new Date().toISOString() });

/** Moves the clock on (never back: set it instead). */
export function advanceClock(c: HostCampaign, minutes: number): HostCampaign {
  if (!Number.isFinite(minutes) || minutes <= 0) return c;
  const k = clockOf(c);
  return touch({ ...c, clock: { ...k, minutes: clamp(k.minutes + minutes) } });
}

/** The next time the clock reads this hour: the next morning at 7, say. */
export function untilHour(minutes: number, hour: number): number {
  const now = minutes % DAY;
  const target = hour * 60;
  return target > now ? target - now : DAY - now + target;
}

/** Sets the clock to a day and time, forwards or back. */
export function setClock(c: HostCampaign, day: number, hour: number, minute: number): HostCampaign {
  const k = clockOf(c);
  return touch({ ...c, clock: { ...k, minutes: clamp((Math.max(1, Math.round(day)) - 1) * DAY + Math.max(0, Math.min(23, Math.round(hour))) * 60 + Math.max(0, Math.min(59, Math.round(minute)))) } });
}

export function showClock(c: HostCampaign, shown: boolean): HostCampaign {
  return touch({ ...c, clock: { ...clockOf(c), shown } });
}

export function readClock(raw: unknown): GameClock | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  return typeof r.minutes === "number" && Number.isFinite(r.minutes) ? { minutes: clamp(r.minutes), shown: r.shown === true } : undefined;
}
