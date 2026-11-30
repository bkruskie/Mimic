import { describe, expect, it } from "vitest";
import { XP_BUDGET_PER_CHARACTER, encounterBudget, encounterDifficulty } from "./mechanics.js";

describe("encounter XP budgets (SRD 5.2.1, Combat Encounters)", () => {
  it("cover every level, each harder difficulty costing more", () => {
    for (let level = 1; level <= 20; level++) {
      const [low, moderate, high] = XP_BUDGET_PER_CHARACTER[level]!;
      expect(low).toBeLessThan(moderate);
      expect(moderate).toBeLessThan(high);
    }
  });

  it("match the SRD's three examples", () => {
    // A low-difficulty encounter for four level 1 characters: 50 × 4.
    expect(encounterBudget([1, 1, 1, 1]).low).toBe(200);
    // A moderate-difficulty encounter for five level 3 characters: 225 × 5.
    expect(encounterBudget([3, 3, 3, 3, 3]).moderate).toBe(1125);
    // A high-difficulty encounter for six level 15 characters: 7,800 × 6.
    expect(encounterBudget([15, 15, 15, 15, 15, 15]).high).toBe(46800);
  });

  it("add up each character's own level in a mixed party", () => {
    expect(encounterBudget([3, 5])).toEqual({ low: 650, moderate: 975, high: 1500 });
    expect(encounterBudget([0, 25])).toEqual(encounterBudget([1, 20]));
    expect(encounterBudget([])).toEqual({ low: 0, moderate: 0, high: 0 });
  });

  it("place an encounter at the first budget it fits within", () => {
    const budget = encounterBudget([1, 1, 1, 1]); // 200, 300, 400
    // The SRD's examples for that low budget: a Bugbear Warrior, two Giant Wasps, six Giant Rats.
    expect(encounterDifficulty(200, budget)).toBe("low");
    expect(encounterDifficulty(150, budget)).toBe("low");
    expect(encounterDifficulty(250, budget)).toBe("moderate");
    expect(encounterDifficulty(400, budget)).toBe("high");
    expect(encounterDifficulty(401, budget)).toBe("over");
  });
});
