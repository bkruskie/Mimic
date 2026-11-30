import { describe, expect, it } from "vitest";
import { roll, type RollResult } from "@mimicbox/dice";
import { DIE_SHAPES, type DieId } from "./faces.gen";
import { faceFor } from "./shapes";
import { diceToShow, facesUp, percentileFaces, restingRotation, rotate, tumbleRotation, type Vec3 } from "./faces";
import { parseLook, presetOf, DICE_PRESETS } from "./settings";

const sequence = (values: number[]) => {
  let i = 0;
  return () => values[i++]!;
};

describe("3D dice faces", () => {
  it("has every value exactly once on every die, with unit normals", () => {
    const want: Record<DieId, number[]> = {
      "4": [1, 2, 3, 4],
      "6": [1, 2, 3, 4, 5, 6],
      "8": [1, 2, 3, 4, 5, 6, 7, 8],
      "10": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      "00": [0, 10, 20, 30, 40, 50, 60, 70, 80, 90],
      "12": Array.from({ length: 12 }, (_, i) => i + 1),
      "20": Array.from({ length: 20 }, (_, i) => i + 1),
    };
    for (const [die, values] of Object.entries(want) as [DieId, number[]][]) {
      expect(DIE_SHAPES[die].faces.map((f) => f.value)).toEqual(values);
      for (const f of DIE_SHAPES[die].faces) {
        expect(Math.hypot(...f.normal)).toBeCloseTo(1, 3);
        expect(Math.abs(f.normal[0] * f.up[0] + f.normal[1] * f.up[1] + f.normal[2] * f.up[2])).toBeLessThan(1e-3);
      }
      expect(DIE_SHAPES[die].rest).toBeGreaterThan(0.3);
      expect(DIE_SHAPES[die].rest).toBeLessThan(1);
    }
  });

  it("turns every face of every die to the top, reading away from the viewer", () => {
    for (const die of Object.keys(DIE_SHAPES) as DieId[]) {
      for (const face of DIE_SHAPES[die].faces) {
        for (const twist of [0, 0.3, -0.35]) {
          const q = restingRotation(face, twist);
          expect(facesUp(q, face.normal, 1e-4)).toBe(true);
          if (twist === 0) {
            const up = rotate(q, face.up);
            [0, 0, -1].forEach((v, i) => expect(up[i]).toBeCloseTo(v, 3));
          }
        }
      }
    }
  });

  it("ends the tumble exactly on the resting rotation", () => {
    const face = faceFor("20", 17);
    const rest = restingRotation(face, 0.2);
    const axis: Vec3 = [0.3, 0.1, -0.8];
    const end = tumbleRotation(rest, axis, 17, 1);
    end.forEach((v, i) => expect(v).toBeCloseTo(rest[i]!, 9));
    expect(facesUp(tumbleRotation(rest, axis, 17, 0), face.normal, 1e-3)).toBe(false);
  });

  it("shows each die of a roll with its real value, and marks dropped dice", () => {
    const result = roll("4d6dl1+2", sequence([5, 1, 6, 3]));
    expect(diceToShow(result)).toEqual([
      { die: "6", value: 5, kept: true },
      { die: "6", value: 1, kept: false },
      { die: "6", value: 6, kept: true },
      { die: "6", value: 3, kept: true },
    ]);
  });

  it("shows a d100 as the percentile die and a d10", () => {
    expect(percentileFaces(100)).toEqual({ tens: 0, units: 10 });
    expect(percentileFaces(10)).toEqual({ tens: 10, units: 10 });
    expect(percentileFaces(5)).toEqual({ tens: 0, units: 5 });
    expect(percentileFaces(47)).toEqual({ tens: 40, units: 7 });
    // Every result reads back from its two faces.
    for (let v = 1; v <= 100; v++) {
      const { tens, units } = percentileFaces(v);
      expect((tens + (units % 10)) || 100).toBe(v);
      expect(faceFor("00", tens)).toBeDefined();
      expect(faceFor("10", units)).toBeDefined();
    }
    const result = roll("d%", sequence([73]));
    expect(diceToShow(result)).toEqual([
      { die: "00", value: 70, kept: true },
      { die: "10", value: 3, kept: true },
    ]);
  });

  it("leaves out dice it has no model for, and caps a huge roll", () => {
    expect(diceToShow(roll("1d3+1d2"))).toEqual([]);
    const big = roll("40d6");
    expect(diceToShow(big)).toHaveLength(20);
    const constantOnly: RollResult = roll("5");
    expect(diceToShow(constantOnly)).toEqual([]);
  });
});

describe("dice colours", () => {
  it("falls back to ivory for missing or malformed colours, and names presets", () => {
    expect(parseLook(null)).toEqual({ die: DICE_PRESETS[0]!.die, ink: DICE_PRESETS[0]!.ink });
    expect(parseLook("{bad json")).toEqual(parseLook(null));
    expect(parseLook(JSON.stringify({ die: "red", ink: "#ffffff" }))).toEqual(parseLook(null));
    expect(parseLook(JSON.stringify({ die: "#ABCDEF", ink: "#000000" }))).toEqual({ die: "#abcdef", ink: "#000000" });
    expect(presetOf({ die: "#9e1b34", ink: "#ffffff" })).toBe("ruby");
    expect(presetOf({ die: "#123456", ink: "#ffffff" })).toBeNull();
  });
});
