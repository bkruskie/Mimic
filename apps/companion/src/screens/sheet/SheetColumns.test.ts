import { describe, expect, it } from "vitest";
import { columnsFor, sidewaysFor } from "./SheetColumns";

describe("the sheet's shape", () => {
  it("keeps one column on a phone either way up", () => {
    for (const [w, h] of [[390, 844], [844, 390], [932, 430], [667, 375]] as const) expect(columnsFor(w, h)).toBe(1);
  });
  it("treats a phone on its side as sideways, and nothing else", () => {
    for (const [w, h] of [[844, 390], [932, 430], [667, 375], [1000, 500]] as const) expect(sidewaysFor(w, h)).toBe(true);
    for (const [w, h] of [[390, 844], [820, 1180], [1180, 820], [1366, 900], [1280, 500]] as const) expect(sidewaysFor(w, h)).toBe(false);
  });
});
