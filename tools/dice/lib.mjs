/**
 * Helpers for tools/dice/convert.mjs: reading ASCII STL, welding, sorting triangles into the die's body and its
 * engraved numbers ("ink"), finding the die's faces, working out which number sits on each face from the
 * OpenSCAD layout, and packing the result into the small binary meshes the app loads.
 *
 * Pure functions on plain arrays, so they can be unit tested (lib.test.mjs). Nothing here runs code from the dice
 * files: the STLs are parsed as text and the layout below is transcribed from dice5.1.scad by hand.
 */

// ---------------------------------------------------------------- vectors

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a) => {
  const l = length(a);
  return l === 0 ? [0, 0, 0] : scale(a, 1 / l);
};

// ---------------------------------------------------------------- STL

/**
 * Reads an ASCII STL into a flat list of triangles, nine numbers each. The file's own facet normals are ignored
 * (they are often rounded); normals come from the winding. Throws on anything that isn't an ASCII STL.
 */
export function parseAsciiStl(text) {
  if (!/^\s*solid\b/.test(text)) throw new Error("Not an ASCII STL: it should start with \"solid\".");
  const out = [];
  const vertex = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  for (const m of text.matchAll(vertex)) {
    const xyz = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (!xyz.every(Number.isFinite)) throw new Error(`A vertex in the STL isn't a number: ${m[0]}`);
    out.push(...xyz);
  }
  if (out.length === 0 || out.length % 9 !== 0) throw new Error("The STL's vertices don't make whole triangles.");
  return out;
}

/** Merges vertices closer than `eps`, drops triangles that collapse. Returns positions and triangle indices. */
export function weld(triangles, eps = 1e-4) {
  const positions = [];
  const indices = [];
  const grid = new Map();
  const keyOf = (x, y, z) => `${Math.round(x / eps)},${Math.round(y / eps)},${Math.round(z / eps)}`;
  const find = (x, y, z) => {
    // Look in the neighbouring cells too, so points either side of a cell boundary still meet.
    const cx = Math.round(x / eps), cy = Math.round(y / eps), cz = Math.round(z / eps);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const hit = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (hit === undefined) continue;
          const p = positions.slice(hit * 3, hit * 3 + 3);
          if (Math.abs(p[0] - x) <= eps && Math.abs(p[1] - y) <= eps && Math.abs(p[2] - z) <= eps) return hit;
        }
    const index = positions.length / 3;
    positions.push(x, y, z);
    grid.set(keyOf(x, y, z), index);
    return index;
  };
  for (let t = 0; t < triangles.length; t += 9) {
    const a = find(triangles[t], triangles[t + 1], triangles[t + 2]);
    const b = find(triangles[t + 3], triangles[t + 4], triangles[t + 5]);
    const c = find(triangles[t + 6], triangles[t + 7], triangles[t + 8]);
    if (a === b || b === c || a === c) continue;
    indices.push(a, b, c);
  }
  return { positions, indices };
}

const vertexAt = (positions, i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];

/** Each triangle's unit normal, area and plane offset (normal · point). */
export function triangleInfo(positions, indices) {
  const info = [];
  for (let t = 0; t < indices.length; t += 3) {
    const a = vertexAt(positions, indices[t]);
    const b = vertexAt(positions, indices[t + 1]);
    const c = vertexAt(positions, indices[t + 2]);
    const n = cross(sub(b, a), sub(c, a));
    const area = length(n) / 2;
    const normal = normalize(n);
    info.push({ normal, area, offset: dot(normal, a), centroid: scale(add(add(a, b), c), 1 / 3) });
  }
  return info;
}

/**
 * Sorts triangles into the die's body and its engraved numbers. The body is the outside of the die: a triangle lies
 * on it when no vertex of the die stands further out along its normal. The numbers are cut into the faces, so their
 * floors and walls sit inside the die and fail that test.
 */
export function classifyTriangles(positions, info, tolerance = 0.02) {
  const count = positions.length / 3;
  return info.map((tri) => {
    let support = -Infinity;
    for (let i = 0; i < count; i++) {
      const d = tri.normal[0] * positions[i * 3] + tri.normal[1] * positions[i * 3 + 1] + tri.normal[2] * positions[i * 3 + 2];
      if (d > support) support = d;
    }
    return tri.offset >= support - tolerance ? "body" : "ink";
  });
}

/**
 * Groups body triangles by direction and returns the `faceCount` largest groups: the die's faces (the small cut
 * corners are left out). Each face has a unit normal and its distance from the origin.
 */
export function findFaces(info, kinds, faceCount, cosTolerance = 0.999) {
  const groups = [];
  info.forEach((tri, i) => {
    if (kinds[i] !== "body" || tri.area === 0) return;
    const g = groups.find((g) => dot(g.normal, tri.normal) > cosTolerance);
    if (g) {
      g.area += tri.area;
      g.weighted = add(g.weighted, scale(tri.normal, tri.area));
      g.offset = Math.max(g.offset, tri.offset);
    } else groups.push({ normal: tri.normal, weighted: scale(tri.normal, tri.area), area: tri.area, offset: tri.offset });
  });
  groups.sort((a, b) => b.area - a.area);
  if (groups.length < faceCount) throw new Error(`Found ${groups.length} faces, expected ${faceCount}.`);
  return groups.slice(0, faceCount).map((g) => ({ normal: normalize(g.weighted), offset: g.offset, area: g.area }));
}

// ---------------------------------------------------------------- the OpenSCAD layout

/** OpenSCAD's rotate([x, y, z]) in degrees: about X, then Y, then Z. As a 3x3 matrix, row-major. */
export function rotation([x, y, z]) {
  const r = Math.PI / 180;
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x * r), Math.sin(x * r), Math.cos(y * r), Math.sin(y * r), Math.cos(z * r), Math.sin(z * r)];
  const rx = [1, 0, 0, 0, cx, -sx, 0, sx, cx];
  const ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const rz = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  return mul3(rz, mul3(ry, rx));
}

function mul3(a, b) {
  const m = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) m[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return m;
}
const apply3 = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];

/** A transform chain, outermost first, as OpenSCAD nests them: ["r", [x,y,z]] rotates, ["t", [x,y,z]] translates. */
export function place(chain) {
  // A glyph sits at its own origin, facing +z, reading upwards along +y.
  let origin = [0, 0, 0];
  let normal = [0, 0, 1];
  let up = [0, 1, 0];
  for (let i = chain.length - 1; i >= 0; i--) {
    const [op, v] = chain[i];
    if (op === "t") origin = add(origin, v);
    else {
      const m = rotation(v);
      origin = apply3(m, origin);
      normal = apply3(m, normal);
      up = apply3(m, up);
    }
  }
  return { origin, normal, up };
}

const R = (v) => ["r", v];
const T = (v) => ["t", v];

// Heights and number orders from dice5.1.scad.
export const HEIGHTS = { 4: 22, 6: 12, 8: 12, 10: 14, "00": 14, 12: 16, 20: 18 };
const TTEXT = ["1", "2", "3", "4", "3", "2", "4", "2", "1", "4", "1", "3"];
const DOTEXT = ["2", "11", "4", "9", "6", "7", "5", "8", "3", "10"];
const DTEXT = ["0", "9", "8", "1", "2", "7", "6", "3", "4", "5"];
const DDTEXT = ["00", "90", "80", "10", "20", "70", "60", "30", "40", "50"];
export const OTEXT_5_1 = ["17", "15", "3", "10", "6", "11", "12", "2", "5", "18", "16", "8", "4", "1", "9", "3", "14", "13", "19", "20"];
export const OTEXT_5 = ["1", "2", "3", "15", "19", "6", "7", "8", "9", "10", "12", "4", "20", "5", "14", "11", "18", "17", "13", "16"];
const TEXTVALS = Array.from({ length: 20 }, (_, i) => String(i + 1));
const W = -15.525;

function deltoText(h, angle, depth, push, texts, prefix) {
  const out = [];
  for (let i = 0; i < 5; i++) {
    const turn = [R([0, 0, 72 * i]), R([angle, 0, 0])];
    out.push({ text: texts[i * 2], chain: [...prefix, ...turn, T([0, push, 0.5 * h - depth])] });
    out.push({ text: texts[i * 2 + 1], chain: [...prefix, ...turn, T([0, -push, -0.5 * h + depth]), R([0, 180, 180])] });
  }
  return out;
}

function octaHalf(h, j, prefix, otext) {
  const out = [{ text: otext[j], chain: [...prefix, R([0, 0, 180]), R([0, 0, 39]), T([0, 0, 0.5 * h - 1])] }];
  for (let i = 0; i < 3; i++) out.push({ text: otext[i + j + 1], chain: [...prefix, R([109.47122, 0, 120 * i]), R([0, 0, 39]), T([0, 0, 0.5 * h - 1])] });
  return out;
}

/**
 * Where each number is engraved, transcribed from dice5.1.scad's text modules and draw modules (the underscores
 * that mark 6 and 9 are left out). `otext` is the d20's order. The supplied d20 STL was exported with dice5.scad's
 * order (OTEXT_5): dice5.1's order lists "3" twice and has no "7", and the proof pictures (convert.mjs --proof)
 * show the mesh's faces reading as OTEXT_5 says.
 */
export function layout(die, otext = OTEXT_5) {
  const h = HEIGHTS[die];
  switch (die) {
    case "4": {
      const lift = [T([0, 0, 0.2 * h])];
      const out = [];
      for (let i = 0; i < 3; i++)
        out.push({ text: TTEXT[i], chain: [...lift, R([180, 0, 0]), T([0, 0, 0.2 * h - 0.6]), R([0, 0, 120 * i]), T([0.26 * h, 0, 0]), R([0, 0, -90])] });
      for (let j = 0; j < 3; j++)
        for (let i = 0; i < 3; i++)
          out.push({
            text: TTEXT[(j + 1) * 3 + i],
            chain: [...lift, R([0, -70.5288, j * 120]), T([0, 0, 0.2 * h - 0.6]), R([0, 0, 120 * i]), T([0.26 * h, 0, 0]), R([0, 0, -90])],
          });
      return out;
    }
    case "6": {
      const c = [T([0, 0, 0.5 * h])];
      const out = [
        { text: "1", chain: [...c, R([0, 0, 180]), T([0, 0, 0.5 * h - 1])] },
        { text: "6", chain: [...c, T([0, 0, -0.5 * h + 1]), R([0, 180, 180])] },
      ];
      for (let i = 0; i < 2; i++) {
        out.push({ text: TEXTVALS[i * 2 + 1], chain: [...c, R([90, 0, 90 * i]), T([0, 0, 0.5 * h - 1])] });
        out.push({ text: TEXTVALS[4 - i * 2], chain: [...c, R([90, 0, 90 * i]), T([0, 0, -0.5 * h + 1]), R([0, 180, 180])] });
      }
      return out;
    }
    case "8": {
      const c = [T([0, 0, 0.5 * h])];
      const out = [
        { text: "1", chain: [...c, R([0, 0, 180]), T([0, 0, 0.5 * h - 0.6])] },
        { text: "8", chain: [...c, T([0, 0, -0.5 * h + 0.6]), R([0, 180, 180])] },
      ];
      for (let i = 0; i < 3; i++) {
        out.push({ text: TEXTVALS[i * 2 + 1], chain: [...c, R([109.47122, 0, 120 * i]), T([0, 0, 0.5 * h - 0.6])] });
        out.push({ text: TEXTVALS[6 - i * 2], chain: [...c, R([109.47122, 0, 120 * i]), T([0, 0, -0.5 * h + 0.6]), R([0, 180, 180])] });
      }
      return out;
    }
    case "10":
      return deltoText(h, 132, 1, 3, DTEXT, [T([0, 0, 0.5 * h]), R([48, 0, 0])]);
    case "00":
      return deltoText(h, 132, 1, 3, DDTEXT, [T([0, 0, 0.5 * h]), R([48, 0, 0])]);
    case "12": {
      const c = [T([0, 0, 0.5 * h])];
      return [
        { text: "12", chain: [...c, R([0, 0, 180]), T([0, 0, 0.5 * h - 0.6])] },
        { text: "1", chain: [...c, T([0, 0, -0.5 * h + 0.6]), R([0, 180, 0])] },
        ...deltoText(h, 116.565, 0.6, 0, DOTEXT, c),
      ];
    }
    case "20": {
      const c = [T([0, 0, 0.5 * h])];
      const out = [...octaHalf(h, 0, [...c, R([70.5288, 0, 60])], otext), ...octaHalf(h, 4, [...c, R([0, 0, 60 + W])], otext)];
      for (let i = 1; i <= 3; i++) out.push(...octaHalf(h, 4 + i * 4, [...c, R([0, 0, i * 120]), R([109.471, 0, 0]), R([0, 0, W])], otext));
      return out;
    }
    default:
      throw new Error(`No layout for a d${die}.`);
  }
}

/** The die's centre in the SCAD frame: the point every placement chain starts from. */
export const centreOf = (die) => [0, 0, (die === "4" ? 0.2 : 0.5) * HEIGHTS[die]];

/**
 * Matches each engraved number to the face it sits on. Returns, per face, its value and the direction the number
 * reads upwards, both in the SCAD frame. A d4 is read at its top corner instead: each corner's value is the number
 * printed beside it on all three faces that meet there.
 */
export function assignValues(die, faces, glyphs) {
  if (glyphs.length !== faces.length * (die === "4" ? 3 : 1)) throw new Error(`The d${die} layout has ${glyphs.length} numbers for ${faces.length} faces.`);
  if (die === "4") {
    // The corner opposite each face points along minus that face's normal.
    const centre = centreOf(die);
    const corners = faces.map((f) => ({ normal: scale(f.normal, -1), values: new Set() }));
    for (const g of glyphs) {
      const p = place(g.chain);
      const dir = normalize(sub(p.origin, centre));
      let best = corners[0];
      for (const c of corners) if (dot(c.normal, dir) > dot(best.normal, dir)) best = c;
      best.values.add(g.text);
    }
    return corners.map((c) => {
      if (c.values.size !== 1) throw new Error(`A d4 corner has the numbers ${[...c.values].join(", ")}; expected one.`);
      return { value: [...c.values][0], normal: c.normal, up: anyPerpendicular(c.normal) };
    });
  }
  const used = new Map();
  for (const g of glyphs) {
    const p = place(g.chain);
    let best = -1;
    let bestDot = -2;
    faces.forEach((f, i) => {
      const d = dot(f.normal, p.normal);
      if (d > bestDot) [best, bestDot] = [i, d];
    });
    if (bestDot < 0.995) throw new Error(`The number ${g.text} on the d${die} matches no face (best ${bestDot.toFixed(4)}).`);
    if (used.has(best)) throw new Error(`Two numbers (${used.get(best).value} and ${g.text}) land on one face of the d${die}.`);
    used.set(best, { value: g.text, normal: faces[best].normal, up: p.up, origin: p.origin });
  }
  if (used.size !== faces.length) throw new Error(`Only ${used.size} of the d${die}'s ${faces.length} faces have numbers.`);
  return [...used.values()];
}

export function anyPerpendicular(n) {
  const helper = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return normalize(cross(n, helper));
}

/** The values a die must show, once each, as engraved. */
export function expectedValues(die) {
  if (die === "10") return Array.from({ length: 10 }, (_, i) => String(i));
  if (die === "00") return Array.from({ length: 10 }, (_, i) => (i === 0 ? "00" : String(i * 10)));
  return Array.from({ length: Number(die) }, (_, i) => String(i + 1));
}

/** Throws unless every value appears exactly once. */
export function checkValues(die, values) {
  const want = expectedValues(die).sort().join(",");
  const got = [...values].sort().join(",");
  if (want !== got) throw new Error(`The d${die}'s faces read ${got}; expected ${want}.`);
}

/** The number a face shows, as the app counts it: a d10's "0" is 10, a percentile die's "00" is 0. */
export function faceNumber(die, text) {
  if (die === "10" && text === "0") return 10;
  return Number(text);
}

// ---------------------------------------------------------------- packing

export const FORMAT_VERSION = 1;

/**
 * Packs one die into the app's binary mesh format, little-endian:
 *   bytes 0-3   "MBD1"
 *   4-15        uint32 vertex count, uint32 body index count, uint32 number (ink) index count
 *   16-19       float32 extent: a position is int16 / 32767 * extent
 *   then        int16 x, y, z per vertex, padded to a multiple of 4 bytes
 *   then        uint16 indices: the body's triangles, then the numbers'.
 */
export function pack({ positions, bodyIndices, inkIndices }) {
  const vertexCount = positions.length / 3;
  if (vertexCount > 65535) throw new Error("Too many vertices for 16-bit indices.");
  let extent = 0;
  for (const v of positions) extent = Math.max(extent, Math.abs(v));
  const header = 4 + 4 * 4;
  const posBytes = vertexCount * 6;
  const padded = posBytes + (posBytes % 4 === 0 ? 0 : 4 - (posBytes % 4));
  const buffer = new ArrayBuffer(header + padded + (bodyIndices.length + inkIndices.length) * 2);
  const view = new DataView(buffer);
  [0x4d, 0x42, 0x44, 0x31].forEach((b, i) => view.setUint8(i, b));
  view.setUint32(4, vertexCount, true);
  view.setUint32(8, bodyIndices.length, true);
  view.setUint32(12, inkIndices.length, true);
  view.setFloat32(16, extent, true);
  positions.forEach((v, i) => view.setInt16(header + i * 2, Math.round((v / extent) * 32767), true));
  [...bodyIndices, ...inkIndices].forEach((v, i) => view.setUint16(header + padded + i * 2, v, true));
  return new Uint8Array(buffer);
}

/** The reverse of pack, as the app reads it. */
export function unpack(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic !== "MBD1") throw new Error("Not a Mimic Box die mesh.");
  const vertexCount = view.getUint32(4, true);
  const bodyCount = view.getUint32(8, true);
  const inkCount = view.getUint32(12, true);
  const extent = view.getFloat32(16, true);
  const header = 20;
  const posBytes = vertexCount * 6;
  const padded = posBytes + (posBytes % 4 === 0 ? 0 : 4 - (posBytes % 4));
  const positions = [];
  for (let i = 0; i < vertexCount * 3; i++) positions.push((view.getInt16(header + i * 2, true) / 32767) * extent);
  const indices = [];
  for (let i = 0; i < bodyCount + inkCount; i++) indices.push(view.getUint16(header + padded + i * 2, true));
  return { positions, bodyIndices: indices.slice(0, bodyCount), inkIndices: indices.slice(bodyCount) };
}

/**
 * The die's centre and inradius: the point equally far inside every face. Each STL sits wherever it was exported,
 * so this is solved from the faces (least squares over offset_i = normal_i · centre + r) rather than assumed.
 */
export function solveCentre(faces) {
  // Normal equations for [cx, cy, cz, r].
  const A = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  const b = [0, 0, 0, 0];
  for (const f of faces) {
    const row = [...f.normal, 1];
    for (let i = 0; i < 4; i++) {
      b[i] += row[i] * f.offset;
      for (let j = 0; j < 4; j++) A[i][j] += row[i] * row[j];
    }
  }
  const x = solve4(A, b);
  return { centre: x.slice(0, 3), radius: x[3] };
}

function solve4(A, b) {
  const n = 4;
  const m = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    if (Math.abs(m[col][col]) < 1e-12) throw new Error("The faces don't enclose a centre.");
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const k = m[r][col] / m[col][col];
      for (let c = col; c <= n; c++) m[r][c] -= k * m[col][c];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}
