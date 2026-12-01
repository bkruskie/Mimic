import { describe, expect, it } from "vitest";
import { UvttError, isUvttName, readUvtt } from "./index.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const file = (extra: Record<string, unknown> = {}) => ({ format: 0.3, resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 6 }, pixels_per_grid: 70 }, image: PNG, ...extra });

describe("Universal VTT files", () => {
  it("give the grid and picture", () => {
    const m = readUvtt(file());
    expect([m.cols, m.rows, m.pixelsPerGrid]).toEqual([10, 6, 70]);
    expect(m.image.startsWith("data:image/png;base64,")).toBe(true);
    expect(isUvttName("Crypt.dd2vtt")).toBe(true);
    expect(isUvttName("crypt.png")).toBe(false);
  });
  it("turn wall lines into squares: along a grid line, the squares to its left or above", () => {
    // An up-and-down wall on the line x = 3 from y = 1 to 3, and one across on y = 2 from x = 5 to 7.
    const m = readUvtt(file({ line_of_sight: [[{ x: 3, y: 1 }, { x: 3, y: 3 }], [{ x: 5, y: 2 }, { x: 7, y: 2 }]] }));
    const cells = m.walls.map((i) => [i % 10, Math.floor(i / 10)]);
    expect(cells).toContainEqual([2, 1]);
    expect(cells).toContainEqual([2, 2]);
    expect(cells).not.toContainEqual([3, 1]);
    expect(cells).toContainEqual([5, 1]);
    expect(cells).toContainEqual([6, 1]);
    expect(cells).not.toContainEqual([5, 2]);
    // A slanting wall takes the squares it crosses.
    expect(readUvtt(file({ line_of_sight: [[{ x: 0.5, y: 0.5 }, { x: 2.5, y: 2.5 }]] })).walls).toEqual([0, 11, 22]);
  });
  it("puts doors and lights on squares, and a door clears the wall square under it", () => {
    const m = readUvtt(file({ line_of_sight: [[{ x: 3, y: 0 }, { x: 3, y: 6 }]], portals: [{ position: { x: 3, y: 2.5 }, closed: true }], lights: [{ position: { x: 1.5, y: 1.5 }, range: 4 }] }));
    expect(m.doors).toEqual([{ index: 22, open: false }]);
    expect(m.walls).not.toContain(22);
    expect(m.lights).toEqual([{ x: 1, y: 1, radius: 4 }]);
  });
  it("says what's wrong with a file it can't read", () => {
    expect(() => readUvtt({ hello: 1 })).toThrow(UvttError);
    expect(() => readUvtt(file({ resolution: { map_size: { x: 500, y: 5 }, pixels_per_grid: 70 } }))).toThrow(/up to 200 squares/);
    expect(() => readUvtt(file({ image: "" }))).toThrow(/no picture/);
    expect(() => readUvtt(file({ image: "data:text/html;base64,PHNjcmlwdD4=" }))).toThrow(/PNG, JPEG or WebP/);
  });
});
