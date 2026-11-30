import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import * as L from "./lib.mjs";
import { DIE_SHAPES } from "../../apps/companion/src/dice3d/faces.gen.ts";

// A unit cube from 0 to 1, as an ASCII STL with outward winding, and a square pit cut into its top face.
const quad = (a, b, c, d) => [[a, b, c], [a, c, d]];
function cubeStl() {
  const v = (x, y, z) => [x, y, z];
  const faces = [
    quad(v(0, 0, 0), v(0, 1, 0), v(1, 1, 0), v(1, 0, 0)), // bottom, -z
    quad(v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1)), // -y
    quad(v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1)), // +x
    quad(v(1, 1, 0), v(0, 1, 0), v(0, 1, 1), v(1, 1, 1)), // +y
    quad(v(0, 1, 0), v(0, 0, 0), v(0, 0, 1), v(0, 1, 1)), // -x
    quad(v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)), // top, +z
    quad(v(0.4, 0.4, 0.9), v(0.6, 0.4, 0.9), v(0.6, 0.6, 0.9), v(0.4, 0.6, 0.9)), // a pit's floor, below the top
  ].flat();
  const facets = faces.map((tri) => `facet normal 0 0 0\n outer loop\n${tri.map((p) => `  vertex ${p.join(" ")}`).join("\n")}\n endloop\nendfacet`);
  return `solid test\n${facets.join("\n")}\nendsolid test\n`;
}

describe("dice mesh conversion", () => {
  it("reads an ASCII STL and refuses anything else", () => {
    const tris = L.parseAsciiStl(cubeStl());
    expect(tris.length).toBe(14 * 9);
    expect(() => L.parseAsciiStl("not an stl")).toThrow(/ASCII STL/);
    expect(() => L.parseAsciiStl("solid x\n vertex 1 2 3\n")).toThrow(/whole triangles/);
  });

  it("welds shared corners", () => {
    const { positions, indices } = L.weld(L.parseAsciiStl(cubeStl()));
    expect(positions.length / 3).toBe(8 + 4);
    expect(indices.length).toBe(14 * 3);
  });

  it("sorts the outside into body and the recessed pit into ink, and finds the six faces", () => {
    const { positions, indices } = L.weld(L.parseAsciiStl(cubeStl()));
    const info = L.triangleInfo(positions, indices);
    const kinds = L.classifyTriangles(positions, info);
    expect(kinds.filter((k) => k === "ink").length).toBe(2);
    expect(kinds.slice(12)).toEqual(["ink", "ink"]);
    const faces = L.findFaces(info, kinds, 6);
    expect(faces).toHaveLength(6);
    const { centre, radius } = L.solveCentre(faces);
    centre.forEach((c) => expect(c).toBeCloseTo(0.5, 6));
    expect(radius).toBeCloseTo(0.5, 6);
  });

  it("packs and unpacks a mesh within quantisation error", () => {
    const positions = [0, 0, 0, 1, -0.5, 0.25, -1, 1, 0.999];
    const bytes = L.pack({ positions, bodyIndices: [0, 1, 2], inkIndices: [2, 1, 0] });
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe("MBD1");
    const back = L.unpack(bytes);
    back.positions.forEach((v, i) => expect(Math.abs(v - positions[i])).toBeLessThan(1 / 32767 + 1e-6));
    expect(back.bodyIndices).toEqual([0, 1, 2]);
    expect(back.inkIndices).toEqual([2, 1, 0]);
  });

  it("follows OpenSCAD's rotation order: x, then y, then z", () => {
    // rotate([90, 0, 90]) takes +z to +x: about x, +z goes to -y; then about z by 90, -y goes to +x.
    const placed = L.place([["r", [90, 0, 90]]]);
    placed.normal.forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0][i], 9));
    const moved = L.place([["t", [1, 2, 3]], ["r", [0, 0, 90]], ["t", [1, 0, 0]]]);
    moved.origin.forEach((v, i) => expect(v).toBeCloseTo([1, 3, 3][i], 9));
  });

  it("lays out every die with each value once, in the order the supplied d20 mesh was made with", () => {
    for (const die of ["4", "6", "8", "10", "00", "12", "20"]) {
      const glyphs = L.layout(die);
      const texts = glyphs.map((g) => g.text);
      if (die === "4") {
        // Three numbers on each face, one beside each corner.
        expect(texts).toHaveLength(12);
        continue;
      }
      expect(() => L.checkValues(die, texts)).not.toThrow();
      // Every number faces outwards from the die's centre.
      for (const g of glyphs) {
        const p = L.place(g.chain);
        expect(L.dot(L.normalize(L.sub(p.origin, L.centreOf(die))), p.normal)).toBeGreaterThan(0.6);
      }
    }
    // dice5.1's order has "3" twice and no "7"; the check catches it.
    expect(() => L.checkValues("20", L.layout("20", L.OTEXT_5_1).map((g) => g.text))).toThrow(/expected/);
  });

  it("reads a d10's 0 as 10 and the percentile die's 00 as 0", () => {
    expect(L.faceNumber("10", "0")).toBe(10);
    expect(L.faceNumber("00", "00")).toBe(0);
    expect(L.faceNumber("00", "90")).toBe(90);
    expect(L.faceNumber("20", "20")).toBe(20);
  });

  it("ships meshes whose faces match the face table, centred and within reach 1", () => {
    for (const [die, shape] of Object.entries(DIE_SHAPES)) {
      const bytes = readFileSync(new URL(`../../apps/companion/public/dice/d${die}.bin`, import.meta.url));
      const { positions, bodyIndices, inkIndices } = L.unpack(new Uint8Array(bytes));
      expect(inkIndices.length).toBeGreaterThan(0);
      for (let i = 0; i < positions.length; i += 3) expect(L.length(positions.slice(i, i + 3))).toBeLessThanOrEqual(1.0001);
      const info = L.triangleInfo(positions, bodyIndices);
      const faces = L.findFaces(info, info.map(() => "body"), die === "4" ? 4 : shape.faces.length, 0.995);
      const { centre, radius } = L.solveCentre(faces);
      centre.forEach((c) => expect(Math.abs(c)).toBeLessThan(1e-2));
      expect(radius).toBeCloseTo(shape.rest, 2);
      for (const f of shape.faces) {
        // A d4's value sits at the corner opposite a face; every other die's on a face.
        const target = die === "4" ? L.scale(f.normal, -1) : f.normal;
        expect(Math.max(...faces.map((g) => L.dot(g.normal, target)))).toBeGreaterThan(0.999);
      }
    }
  });
});
