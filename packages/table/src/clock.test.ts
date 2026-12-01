import { describe, expect, it } from "vitest";
import { advanceClock, clockOf, DAY, describeClock, describeSpan, readClock, setClock, showClock, untilHour } from "./clock.js";
import { eventsDue } from "./events.js";
import type { HostCampaign } from "./host.js";

const base = { id: "c", name: "Test", updatedAt: "" } as unknown as HostCampaign;

describe("game clock", () => {
  it("starts on day 1 at 8 am, hidden", () => {
    expect(clockOf(base)).toEqual({ minutes: 480, shown: false });
    expect(describeClock(480)).toBe("Day 1, 8:00 am (morning)");
  });
  it("describes times and spans", () => {
    expect(describeClock(2 * DAY + 14 * 60 + 5)).toBe("Day 3, 2:05 pm (afternoon)");
    expect(describeClock(0)).toBe("Day 1, 12:00 am (night)");
    expect(describeSpan(90)).toBe("1 hour 30 minutes");
    expect(describeSpan(2 * DAY)).toBe("2 days");
  });
  it("moves on, never back", () => {
    const c = advanceClock(base, 60);
    expect(clockOf(c).minutes).toBe(540);
    expect(advanceClock(c, -10)).toBe(c);
  });
  it("finds the next morning", () => {
    expect(untilHour(480, 7)).toBe(DAY - 60);
    expect(untilHour(300, 7)).toBe(120);
  });
  it("sets and shows", () => {
    const c = showClock(setClock(base, 4, 25, -3), true);
    expect(clockOf(c)).toEqual({ minutes: 3 * DAY + 23 * 60, shown: true });
  });
  it("reads saved clocks", () => {
    expect(readClock({ minutes: 100, shown: true })).toEqual({ minutes: 100, shown: true });
    expect(readClock({ minutes: "x" })).toBeUndefined();
    expect(readClock(null)).toBeUndefined();
  });
  it("finds events whose time has come", () => {
    const c = {
      ...base,
      clock: { minutes: 600, shown: false },
      currentSceneId: "s",
      scenes: [
        {
          id: "s",
          events: [
            { id: "a", when: { kind: "time", minutes: 540 } },
            { id: "b", when: { kind: "time", minutes: 700 } },
            { id: "d", when: { kind: "time", minutes: 500 }, state: "done" },
          ],
        },
      ],
    } as unknown as HostCampaign;
    expect(eventsDue(c).map((e) => e.id)).toEqual(["a"]);
  });
});
