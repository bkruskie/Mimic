import { FIGURES } from "@mimicbox/table";
import { describe, expect, it } from "vitest";
import { FIGURE_ART, tokenNumber } from "./figures";

describe("token figures", () => {
  it("has a drawing for every figure, with paths inside its box", () => {
    for (const f of FIGURES) {
      const layers = FIGURE_ART[f];
      expect(layers.length, f).toBeGreaterThan(0);
      expect(layers[0]!.fill, f).toBe("ink");
      for (const l of layers) {
        // Absolute coordinates stay within the 100 by 100 box (relative arcs are checked by their circles' centres).
        const numbers = l.d.replace(/a[^MLHVCSQZa]*/g, "").match(/-?\d+(\.\d+)?/g)!.map(Number);
        expect(Math.min(...numbers), f).toBeGreaterThanOrEqual(0);
        expect(Math.max(...numbers), f).toBeLessThanOrEqual(100);
      }
    }
  });

  it("reads the number at the end of a creature's name", () => {
    expect(tokenNumber("Bandit 2")).toBe("2");
    expect(tokenNumber("Goblin Warrior 12")).toBe("12");
    expect(tokenNumber("Wren Ashdown")).toBeNull();
    expect(tokenNumber("Room 1234")).toBeNull();
  });
});
