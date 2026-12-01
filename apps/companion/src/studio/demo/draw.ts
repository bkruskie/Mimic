/**
 * Drawing the demo campaign's pictures in code: the two maps from their plans (layouts.ts), and two pictures for
 * the table display. Each is an SVG document as a string, so it needs no image files and nothing licensed; the
 * studio turns it into map tiles and pictures on the DM's device when the demo campaign is made. A seeded random
 * source keeps every drawing the same each time.
 *
 * Map look: warm and readable, top-down. Floors carry their own texture (cobbles, planks, flagstones), walls cast
 * a soft shadow, and a fine grain sits over everything. The grid is drawn by the map view, not baked in.
 */
import { BLOCKS_SIGHT, doorRuns, planColumns, planRows, terrainAt, type Decor, type DemoLayout, type Terrain } from "./layouts";

/** mulberry32: a small seeded random source, so a drawing is the same every time. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Mixes a hex colour toward black (amount < 0) or white (amount > 0). */
export function shade(hex: string, amount: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount));
  return `#${ch.map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, "0")).join("")}`;
}

export const GROUND: Record<Terrain, string> = {
  "#": "#3a2c22",
  o: "#6d675e",
  D: "#6d675e",
  "=": "#7f5a3c",
  p: "#8a7760",
  q: "#837a6a",
  c: "#66594b",
  a: "#5a4836",
  "~": "#1d4650",
  ".": "#6a655c",
  ",": "#584e42",
  S: "#6a655c",
  g: "#4f6b32",
  s: "#c2a875",
  n: "#dfe7ec",
  l: "#3a1a12",
};

const filters = (H: number) => `
<filter id="grain" x="0" y="0" width="100%" height="100%">
  <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/>
  <feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.1 0.62"/>
</filter>
<filter id="mottle" x="0" y="0" width="100%" height="100%">
  <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="3" seed="11"/>
  <feColorMatrix type="matrix" values="0 0 0 0 0.16  0 0 0 0 0.1  0 0 0 0 0.05  0 0 0 1.6 -0.62"/>
</filter>
<filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="6"/></filter>
<filter id="blur2" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2"/></filter>
<radialGradient id="glow"><stop offset="0" stop-color="#ffcf7a" stop-opacity="0.55"/><stop offset="0.45" stop-color="#f0a040" stop-opacity="0.22"/><stop offset="1" stop-color="#f0a040" stop-opacity="0"/></radialGradient>
<radialGradient id="seaglow"><stop offset="0" stop-color="#9fe6d6" stop-opacity="0.5"/><stop offset="1" stop-color="#6fc7b4" stop-opacity="0"/></radialGradient>
<radialGradient id="vignette" cx="0.5" cy="0.5" r="0.75"><stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.45"/></radialGradient>
<linearGradient id="deep" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}"><stop offset="0" stop-color="#2a5d68"/><stop offset="1" stop-color="#123039"/></linearGradient>
`;

/** The SVG document for a demo map, at its full pixel size. */
export function mapSvg(l: DemoLayout): string {
  const S = l.cell;
  const cols = planColumns(l);
  const rws = planRows(l);
  const W = cols * S;
  const H = rws * S;
  const rand = seeded(l.seed ?? (l.key === "docks" ? 1913 : 2207));
  const at = (x: number, y: number) => terrainAt(l, x, y);
  const out: string[] = [];
  const push = (s: string) => out.push(s);
  const between = (a: number, b: number) => a + (b - a) * rand();

  // ----- ground: a base colour per square, then each terrain's own texture -----
  push(`<rect width="${W}" height="${H}" fill="url(#deep)"/>`);
  for (let y = 0; y < rws; y++) {
    for (let x = 0; x < cols; x++) {
      const t = at(x, y)!;
      if (t === "~") continue;
      // Pillars and doors stand on the floor around them.
      const base: Terrain = t === "o" || t === "D" ? floorNear(l, x, y) : t;
      push(`<rect x="${x * S}" y="${y * S}" width="${S}" height="${S}" fill="${GROUND[base]}"/>`);
    }
  }
  for (let y = 0; y < rws; y++) {
    for (let x = 0; x < cols; x++) {
      const t = at(x, y)!;
      const base: Terrain = t === "o" || t === "D" ? floorNear(l, x, y) : t;
      const X = x * S;
      const Y = y * S;
      if (base === "c") push(cobbles(X, Y, S, rand));
      else if (base === "." || base === "S") push(flagstones(X, Y, S, rand));
      else if (base === "q") push(quay(X, Y, S, rand, y));
      else if (base === "a" || base === ",") push(dirt(X, Y, S, rand, base === ","));
      else if (base === "g") push(grass(X, Y, S, rand));
      else if (base === "s") push(sand(X, Y, S, rand));
      else if (base === "n") push(snow(X, Y, S, rand));
      else if (base === "l") push(lava(X, Y, S, rand));
    }
  }
  push(planks(l, "=", "across", rand));
  push(planks(l, "p", "down", rand));
  push(stairs(l));
  // Big, soft colour variation over the ground (not the water), then the water, then the walls' shadows.
  push(`<rect width="${W}" height="${H}" filter="url(#mottle)" opacity="0.8"/>`);
  push(water(l, rand));
  push(posts(l));
  const shadows: string[] = [];
  for (let y = 0; y < rws; y++)
    for (let x = 0; x < cols; x++) if (BLOCKS_SIGHT.includes(at(x, y)!)) shadows.push(at(x, y) === "o" ? `<circle cx="${x * S + S / 2 + 7}" cy="${y * S + S / 2 + 9}" r="${S * 0.36}"/>` : `<rect x="${x * S + 7}" y="${y * S + 9}" width="${S}" height="${S}"/>`);
  push(`<g fill="#000" opacity="0.5" filter="url(#soft)">${shadows.join("")}</g>`);

  // ----- walls -----
  push(l.look === "town" ? townWalls(l, rand) : rockWalls(l, rand));
  for (let y = 0; y < rws; y++) for (let x = 0; x < cols; x++) if (at(x, y) === "o") push(pillar(x * S, y * S, S));
  for (let y = 0; y < rws; y++) for (let x = 0; x < cols; x++) if (at(x, y) === "D") push(door(x * S, y * S, S, doorRuns(l, x, y), l.look));

  // ----- things on the map, then light and grain -----
  for (const d of l.decor) push(decor(d, S, rand));
  push(`<rect width="${W}" height="${H}" filter="url(#grain)" opacity="0.5"/>`);
  if (l.look === "under") push(`<rect width="${W}" height="${H}" fill="url(#vignette)"/>`);
  // Lava glows through everything above it.
  for (let y = 0; y < rws; y++) for (let x = 0; x < cols; x++) if (at(x, y) === "l") push(`<circle cx="${x * S + S / 2}" cy="${y * S + S / 2}" r="${S * 0.9}" fill="url(#glow)" opacity="0.7"/>`);
  for (const d of l.decor) {
    const cx = (d.x + (d.w ?? 1) / 2) * S;
    const cy = (d.y + (d.h ?? 1) / 2) * S;
    if (d.kind === "lamppost" || d.kind === "brazier" || d.kind === "campfire") push(`<circle cx="${cx}" cy="${cy}" r="${S * 2.4}" fill="url(#glow)"/>`);
    if (d.kind === "glow") push(`<circle cx="${cx}" cy="${cy}" r="${S * 1.8}" fill="url(#seaglow)"/>`);
    if (d.kind === "lens") push(`<circle cx="${cx}" cy="${cy}" r="${S * 1.4}" fill="url(#glow)"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${filters(H)}</defs>${out.join("")}</svg>`;
}

/** The floor a pillar or door stands on: whatever most of its neighbours are. */
function floorNear(l: DemoLayout, x: number, y: number): Terrain {
  const n = [terrainAt(l, x - 1, y), terrainAt(l, x + 1, y), terrainAt(l, x, y - 1), terrainAt(l, x, y + 1)].filter(
    (t): t is Terrain => t !== null && t !== "#" && t !== "o" && t !== "D" && t !== "~",
  );
  return n.find((t) => t === "=") ?? n[0] ?? ".";
}

function cobbles(X: number, Y: number, S: number, rand: () => number): string {
  const n = 4;
  const s = S / n;
  let o = "";
  for (let j = 0; j < n; j++) {
    const shift = j % 2 ? s / 2 : 0;
    for (let i = -1; i < n; i++) {
      const cx = X + i * s + shift + s / 2;
      if (cx < X - 1 || cx > X + S + 1) continue;
      const w = s * (0.78 + rand() * 0.14);
      const h = s * (0.72 + rand() * 0.16);
      const tone = shade("#7a6b5a", (rand() - 0.5) * 0.36);
      o += `<rect x="${r1(cx - w / 2)}" y="${r1(Y + j * s + (s - h) / 2)}" width="${r1(w)}" height="${r1(h)}" rx="${r1(s * 0.32)}" fill="${tone}" stroke="#3d342b" stroke-width="1.2"/>`;
    }
  }
  return o;
}

function flagstones(X: number, Y: number, S: number, rand: () => number): string {
  // Each square is one stone, or two halves, or four quarters, with a dark joint.
  const split = rand();
  const parts: [number, number, number, number][] =
    split < 0.4 ? [[0, 0, 1, 1]] : split < 0.65 ? [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]] : split < 0.85 ? [[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]] : [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]];
  let o = "";
  for (const [a, b, w, h] of parts) {
    const tone = shade("#77726a", (rand() - 0.55) * 0.3);
    o += `<rect x="${r1(X + a * S + 1.5)}" y="${r1(Y + b * S + 1.5)}" width="${r1(w * S - 3)}" height="${r1(h * S - 3)}" rx="3" fill="${tone}" stroke="#2f2b26" stroke-width="1.5"/>`;
    if (rand() < 0.18) {
      const x0 = X + a * S + rand() * w * S;
      const y0 = Y + b * S + rand() * h * S;
      o += `<path d="M${r1(x0)} ${r1(y0)}l${r1((rand() - 0.5) * 18)} ${r1((rand() - 0.5) * 18)}l${r1((rand() - 0.5) * 14)} ${r1((rand() - 0.5) * 14)}" stroke="#3a352f" stroke-width="1" fill="none"/>`;
    }
  }
  return o;
}

function quay(X: number, Y: number, S: number, rand: () => number, row: number): string {
  let o = "";
  const shift = row % 2 ? S / 2 : 0;
  for (const top of [0, S / 2]) {
    for (const left of [-S / 2 + shift, shift, S / 2 + shift]) {
      const x0 = Math.max(X, X + left);
      const x1 = Math.min(X + S, X + left + S);
      if (x1 - x0 < 2) continue;
      o += `<rect x="${r1(x0 + 1)}" y="${r1(Y + top + 1)}" width="${r1(x1 - x0 - 2)}" height="${r1(S / 2 - 2)}" fill="${shade("#8b826f", (rand() - 0.5) * 0.25)}" stroke="#3f382f" stroke-width="1.5"/>`;
    }
  }
  return o;
}

function grass(X: number, Y: number, S: number, rand: () => number): string {
  let o = "";
  for (let i = 0; i < 14; i++) {
    const x = X + rand() * S;
    const y = Y + rand() * S;
    const h = 4 + rand() * 7;
    const lean = (rand() - 0.5) * 6;
    o += `<path d="M${r1(x)} ${r1(y)}l${r1(lean)} ${r1(-h)}M${r1(x + 2)} ${r1(y)}l${r1(lean + 2)} ${r1(-h * 0.8)}" stroke="${shade("#6f8f44", (rand() - 0.5) * 0.4)}" stroke-width="1.6" stroke-linecap="round"/>`;
  }
  if (rand() < 0.12) o += `<circle cx="${r1(X + rand() * S)}" cy="${r1(Y + rand() * S)}" r="2.2" fill="${["#e8d36a", "#e7e2d4", "#c77dff"][Math.floor(rand() * 3)]}"/>`;
  return o;
}

function sand(X: number, Y: number, S: number, rand: () => number): string {
  let o = "";
  for (let i = 0; i < 16; i++) o += `<circle cx="${r1(X + rand() * S)}" cy="${r1(Y + rand() * S)}" r="${r1(0.8 + rand() * 1.4)}" fill="${shade("#b69a66", (rand() - 0.5) * 0.4)}"/>`;
  if (rand() < 0.3) o += `<path d="M${r1(X + rand() * S * 0.3)} ${r1(Y + S * (0.3 + rand() * 0.4))}q${r1(S * 0.3)} -6 ${r1(S * 0.6)} 0" stroke="#a88d5c" stroke-width="1.5" fill="none" opacity="0.6"/>`;
  return o;
}

function snow(X: number, Y: number, S: number, rand: () => number): string {
  let o = "";
  for (let i = 0; i < 5; i++) o += `<circle cx="${r1(X + rand() * S)}" cy="${r1(Y + rand() * S)}" r="${r1(4 + rand() * 9)}" fill="${shade("#cbd8df", (rand() - 0.5) * 0.12)}" opacity="0.7"/>`;
  return o;
}

function lava(X: number, Y: number, S: number, rand: () => number): string {
  let o = "";
  for (let i = 0; i < 3; i++) {
    let x = X + rand() * S;
    let y = Y + rand() * S;
    let d = `M${r1(x)} ${r1(y)}`;
    for (let k = 0; k < 3; k++) {
      x = Math.max(X, Math.min(X + S, x + (rand() - 0.5) * S * 0.6));
      y = Math.max(Y, Math.min(Y + S, y + (rand() - 0.5) * S * 0.6));
      d += `L${r1(x)} ${r1(y)}`;
    }
    o += `<path d="${d}" stroke="#ff8a2a" stroke-width="${r1(2 + rand() * 3)}" fill="none" stroke-linecap="round"/><path d="${d}" stroke="#ffd36a" stroke-width="1" fill="none"/>`;
  }
  return o;
}

function dirt(X: number, Y: number, S: number, rand: () => number, cave: boolean): string {
  let o = "";
  for (let i = 0; i < (cave ? 7 : 9); i++) {
    const r = cave ? 2 + rand() * 6 : 1 + rand() * 2.5;
    o += `<circle cx="${r1(X + rand() * S)}" cy="${r1(Y + rand() * S)}" r="${r1(r)}" fill="${shade(cave ? "#6b6052" : "#6e5a44", (rand() - 0.5) * 0.4)}"/>`;
  }
  return o;
}

/** Wooden boards over runs of squares: "across" boards run left to right, "down" boards top to bottom. */
function planks(l: DemoLayout, t: Terrain, dir: "across" | "down", rand: () => number): string {
  const S = l.cell;
  const cols = planColumns(l);
  const rws = planRows(l);
  const base = t === "=" ? "#82593a" : "#8f7c62";
  const line = t === "=" ? "#3e2818" : "#43392d";
  let o = "";
  const n = 4;
  const b = S / n;
  const runs: { x: number; y: number; len: number }[] = [];
  if (dir === "across") {
    for (let y = 0; y < rws; y++) for (let x = 0; x < cols; ) {
      if (terrainAt(l, x, y) !== t) { x++; continue; }
      let e = x;
      while (terrainAt(l, e, y) === t) e++;
      runs.push({ x, y, len: e - x });
      x = e;
    }
  } else {
    for (let x = 0; x < cols; x++) for (let y = 0; y < rws; ) {
      if (terrainAt(l, x, y) !== t) { y++; continue; }
      let e = y;
      while (terrainAt(l, x, e) === t) e++;
      runs.push({ x, y, len: e - y });
      y = e;
    }
  }
  for (const r of runs) {
    for (let k = 0; k < n; k++) {
      // Boards of random length along the run, with a joint and two nails at each end.
      let pos = -rand() * S;
      while (pos < r.len * S) {
        const len = S * (1.2 + rand() * 1.6);
        const a = Math.max(0, pos);
        const z = Math.min(r.len * S, pos + len);
        const tone = shade(base, (rand() - 0.5) * 0.28);
        const [x, y, w, h] = dir === "across" ? [r.x * S + a, r.y * S + k * b, z - a, b] : [r.x * S + k * b, r.y * S + a, b, z - a];
        o += `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="${tone}" stroke="${line}" stroke-width="1.2"/>`;
        if (rand() < 0.5) {
          // A grain line along the board.
          o += dir === "across" ? `<path d="M${r1(x + 4)} ${r1(y + b * (0.3 + rand() * 0.4))}h${r1(Math.max(0, w - 8))}" stroke="${shade(tone, -0.2)}" stroke-width="0.8"/>` : `<path d="M${r1(x + b * (0.3 + rand() * 0.4))} ${r1(y + 4)}v${r1(Math.max(0, h - 8))}" stroke="${shade(tone, -0.2)}" stroke-width="0.8"/>`;
        }
        pos += len;
      }
    }
  }
  return o;
}

/** Posts along the sides of a pier, where it meets the water. */
function posts(l: DemoLayout): string {
  const S = l.cell;
  let o = "";
  for (let y = 0; y < planRows(l); y++) for (let x = 0; x < planColumns(l); x++) {
    if (terrainAt(l, x, y) !== "p") continue;
    for (const [dx, nx] of [[0, -1], [S, 1]] as const) {
      if (terrainAt(l, x + nx, y) === "~") o += `<circle cx="${x * S + dx}" cy="${y * S + S / 2}" r="6" fill="#4b3d2e" stroke="#2a2119" stroke-width="2"/>`;
    }
  }
  return o;
}

/** Ripples on the water, foam where it meets stone or wood, and a dark edge under the quay. */
function water(l: DemoLayout, rand: () => number): string {
  const S = l.cell;
  let o = "";
  for (let y = 0; y < planRows(l); y++) {
    for (let x = 0; x < planColumns(l); x++) {
      if (terrainAt(l, x, y) !== "~") continue;
      const X = x * S;
      const Y = y * S;
      o += `<rect x="${X}" y="${Y}" width="${S}" height="${S}" fill="${l.look === "under" ? "#173c45" : "url(#deep)"}"/>`;
      for (let i = 0; i < 3; i++) {
        const cx = X + rand() * S;
        const cy = Y + rand() * S;
        const w = 8 + rand() * 18;
        o += `<path d="M${r1(cx - w)} ${r1(cy)}q${r1(w / 2)} -4 ${r1(w)} 0t${r1(w)} 0" stroke="#5f9ea4" stroke-opacity="0.45" stroke-width="1.6" fill="none"/>`;
      }
      const edges: [number, number, string][] = [
        [0, -1, `M${X} ${Y + 3}h${S}`],
        [0, 1, `M${X} ${Y + S - 3}h${S}`],
        [-1, 0, `M${X + 3} ${Y}v${S}`],
        [1, 0, `M${X + S - 3} ${Y}v${S}`],
      ];
      for (const [dx, dy, d] of edges) {
        const n = terrainAt(l, x + dx, y + dy);
        if (n !== null && n !== "~") o += `<path d="${d}" stroke="#d8ebe3" stroke-opacity="0.55" stroke-width="3" stroke-dasharray="7 5" fill="none"/>`;
        if (n !== null && n !== "~" && dy === -1) o += `<rect x="${X}" y="${Y}" width="${S}" height="10" fill="#0c1f24" opacity="0.5"/>`;
      }
    }
  }
  return o;
}

function stairs(l: DemoLayout): string {
  const S = l.cell;
  let o = "";
  for (let y = 0; y < planRows(l); y++) {
    for (let x = 0; x < planColumns(l); x++) {
      if (terrainAt(l, x, y) !== "S") continue;
      for (let k = 0; k < 4; k++) {
        const top = y * S + (k * S) / 4;
        o += `<rect x="${x * S}" y="${top}" width="${S}" height="${S / 4}" fill="${shade("#8a847a", -0.08 * (k + (terrainAt(l, x, y - 1) === "S" ? 0 : 4)))}" stroke="#2c2924" stroke-width="1.5"/>`;
      }
    }
  }
  return o;
}

const blocks = (t: Terrain | null) => t === null || t === "#";

function townWalls(l: DemoLayout, rand: () => number): string {
  const S = l.cell;
  let o = "";
  for (let y = 0; y < planRows(l); y++) {
    for (let x = 0; x < planColumns(l); x++) {
      if (terrainAt(l, x, y) !== "#") continue;
      const X = x * S;
      const Y = y * S;
      // Timber-framed stone: a warm grey-brown block, a darker beam along its middle, lighter where it faces a room.
      o += `<rect x="${X}" y="${Y}" width="${S}" height="${S}" fill="${shade("#4a3a2e", (rand() - 0.5) * 0.12)}"/>`;
      const across = !blocks(terrainAt(l, x, y - 1)) || !blocks(terrainAt(l, x, y + 1));
      o += across ? `<rect x="${X}" y="${Y + S * 0.38}" width="${S}" height="${S * 0.24}" fill="#2c2018"/>` : `<rect x="${X + S * 0.38}" y="${Y}" width="${S * 0.24}" height="${S}" fill="#2c2018"/>`;
      for (const [dx, dy, d] of [
        [0, -1, `M${X} ${Y + 2}h${S}`],
        [0, 1, `M${X} ${Y + S - 2}h${S}`],
        [-1, 0, `M${X + 2} ${Y}v${S}`],
        [1, 0, `M${X + S - 2} ${Y}v${S}`],
      ] as const) {
        if (!blocks(terrainAt(l, x + dx, y + dy)) && terrainAt(l, x + dx, y + dy) !== "D") o += `<path d="${d}" stroke="#a48a6c" stroke-width="3"/>`;
      }
    }
  }
  return o;
}

function rockWalls(l: DemoLayout, rand: () => number): string {
  const S = l.cell;
  let o = "";
  for (let y = 0; y < planRows(l); y++) {
    for (let x = 0; x < planColumns(l); x++) {
      if (terrainAt(l, x, y) !== "#") continue;
      const X = x * S;
      const Y = y * S;
      o += `<rect x="${X}" y="${Y}" width="${S}" height="${S}" fill="#2c2520"/>`;
      // A few rough stones in the rock.
      for (let i = 0; i < 3; i++) o += `<circle cx="${r1(X + rand() * S)}" cy="${r1(Y + rand() * S)}" r="${r1(4 + rand() * 9)}" fill="${shade("#342c26", (rand() - 0.5) * 0.2)}"/>`;
      // Dressed stone where the wall faces a room.
      for (const [dx, dy, rx, ry, w, h] of [
        [0, -1, 0, 0, S, 10],
        [0, 1, 0, S - 10, S, 10],
        [-1, 0, 0, 0, 10, S],
        [1, 0, S - 10, 0, 10, S],
      ] as const) {
        const n = terrainAt(l, x + dx, y + dy);
        if (!blocks(n) && n !== "D") o += `<rect x="${X + rx}" y="${Y + ry}" width="${w}" height="${h}" fill="#5a5148" stroke="#221d19" stroke-width="1.5"/>`;
      }
    }
  }
  return o;
}

function pillar(X: number, Y: number, S: number): string {
  const c = `cx="${X + S / 2}" cy="${Y + S / 2}"`;
  return `<circle ${c} r="${S * 0.4}" fill="#5c564d" stroke="#25211d" stroke-width="2"/><circle ${c} r="${S * 0.3}" fill="#8a8377"/><circle cx="${X + S / 2 - 5}" cy="${Y + S / 2 - 5}" r="${S * 0.12}" fill="#a39b8d"/>`;
}

function door(X: number, Y: number, S: number, runs: "across" | "down", look: DemoLayout["look"]): string {
  const frame = look === "town" ? "#2c2018" : "#25201b";
  const wood = "#8a5c34";
  const [x, y, w, h] = runs === "across" ? [X, Y + S * 0.3, S, S * 0.4] : [X + S * 0.3, Y, S * 0.4, S];
  const jambs =
    runs === "across"
      ? `<rect x="${X}" y="${Y + S * 0.22}" width="${S * 0.12}" height="${S * 0.56}" fill="${frame}"/><rect x="${X + S * 0.88}" y="${Y + S * 0.22}" width="${S * 0.12}" height="${S * 0.56}" fill="${frame}"/>`
      : `<rect x="${X + S * 0.22}" y="${Y}" width="${S * 0.56}" height="${S * 0.12}" fill="${frame}"/><rect x="${X + S * 0.22}" y="${Y + S * 0.88}" width="${S * 0.56}" height="${S * 0.12}" fill="${frame}"/>`;
  const boards = runs === "across" ? `<path d="M${x + w / 3} ${y}v${h}M${x + (2 * w) / 3} ${y}v${h}" stroke="#4b2f19" stroke-width="1.5"/>` : `<path d="M${x} ${y + h / 3}h${w}M${x} ${y + (2 * h) / 3}h${w}" stroke="#4b2f19" stroke-width="1.5"/>`;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${wood}" stroke="${frame}" stroke-width="2.5"/>${boards}${jambs}`;
}

/** One thing on the map. Sizes are in squares; the drawing fills its squares with a little room to spare. */
function decor(d: Decor, S: number, rand: () => number): string {
  const X = d.x * S;
  const Y = d.y * S;
  const W = (d.w ?? 1) * S;
  const H = (d.h ?? 1) * S;
  const cx = X + W / 2;
  const cy = Y + H / 2;
  const ink = "#2a1d14";
  switch (d.kind) {
    case "crate": {
      const p = S * 0.1;
      const tone = shade("#a07a4c", (rand() - 0.5) * 0.2);
      return `<g transform="rotate(${r1((rand() - 0.5) * 16)} ${cx} ${cy})"><rect x="${X + p}" y="${Y + p}" width="${W - 2 * p}" height="${H - 2 * p}" fill="${tone}" stroke="${ink}" stroke-width="2.5"/><path d="M${X + p} ${Y + p}L${X + W - p} ${Y + H - p}M${X + W - p} ${Y + p}L${X + p} ${Y + H - p}" stroke="${shade(tone, -0.35)}" stroke-width="3"/><rect x="${X + p + 5}" y="${Y + p + 5}" width="${W - 2 * p - 10}" height="${H - 2 * p - 10}" fill="none" stroke="${shade(tone, -0.25)}" stroke-width="1.5"/></g>`;
    }
    case "barrel":
      return `<circle cx="${cx}" cy="${cy}" r="${S * 0.36}" fill="#7d5634" stroke="${ink}" stroke-width="2.5"/><circle cx="${cx}" cy="${cy}" r="${S * 0.27}" fill="none" stroke="#3b3b3b" stroke-width="3"/><circle cx="${cx}" cy="${cy}" r="${S * 0.12}" fill="#5e3f24"/>`;
    case "table":
      return `<circle cx="${cx}" cy="${cy}" r="${S * 0.42}" fill="#8d6340" stroke="${ink}" stroke-width="2.5"/><circle cx="${cx - 8}" cy="${cy - 4}" r="5" fill="#d8cdb4"/><circle cx="${cx + 9}" cy="${cy + 6}" r="4" fill="#b7a58a"/>`;
    case "stool":
      return `<circle cx="${cx}" cy="${cy}" r="${S * 0.2}" fill="#6e4b2e" stroke="${ink}" stroke-width="2"/>`;
    case "counter":
    case "desk":
      return `<rect x="${X + 3}" y="${Y + S * 0.18}" width="${W - 6}" height="${H - S * 0.36}" rx="3" fill="${d.kind === "desk" ? "#6d4a2e" : "#7b5535"}" stroke="${ink}" stroke-width="2.5"/>${d.kind === "desk" ? `<rect x="${X + 12}" y="${Y + S * 0.28}" width="${S * 0.5}" height="${S * 0.36}" fill="#e2d6b8" transform="rotate(-6 ${X + 20} ${cy})"/><circle cx="${X + W - 18}" cy="${cy}" r="5" fill="#222"/>` : `<rect x="${X + W * 0.6}" y="${Y + S * 0.28}" width="10" height="${H - S * 0.56}" fill="#c9a24a"/>`}`;
    case "shelf": {
      let o = `<rect x="${X + 2}" y="${Y + 2}" width="${W - 4}" height="${H - 4}" fill="#5a3d26" stroke="${ink}" stroke-width="2.5"/>`;
      const along = W >= H;
      const n = Math.round((along ? W : H) / (S * 0.3));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const px = along ? X + W * t : cx;
        const py = along ? cy : Y + H * t;
        o += `<circle cx="${r1(px)}" cy="${r1(py)}" r="${r1(S * (0.08 + rand() * 0.05))}" fill="${["#c9a24a", "#7fa66b", "#b9b0a0", "#a0522d"][Math.floor(rand() * 4)]}" stroke="${ink}" stroke-width="1"/>`;
      }
      return o;
    }
    case "bed":
      return `<rect x="${X + 6}" y="${Y + 4}" width="${W - 12}" height="${H - 8}" rx="4" fill="#6f5a45" stroke="${ink}" stroke-width="2.5"/><rect x="${X + 10}" y="${Y + 8}" width="${W - 20}" height="${S * 0.3}" rx="4" fill="#d4c7ab"/><rect x="${X + 8}" y="${Y + S * 0.6}" width="${W - 16}" height="${H - S * 0.7}" fill="#7a3f36"/>`;
    case "hearth":
      return `<rect x="${X + 2}" y="${Y + 2}" width="${W - 4}" height="${H - 8}" fill="#57504a" stroke="${ink}" stroke-width="2.5"/><rect x="${X + W * 0.2}" y="${Y + 8}" width="${W * 0.6}" height="${H * 0.5}" fill="#1e1612"/><circle cx="${cx}" cy="${Y + H * 0.35}" r="${S * 0.2}" fill="#f0a040" filter="url(#blur2)"/><circle cx="${cx}" cy="${Y + H * 0.35}" r="${S * 0.1}" fill="#ffd98a"/>`;
    case "rug":
      return `<rect x="${X + 6}" y="${Y + 6}" width="${W - 12}" height="${H - 12}" fill="#7a2f2a" stroke="#4a1a17" stroke-width="3"/><rect x="${X + 16}" y="${Y + 16}" width="${W - 32}" height="${H - 32}" fill="none" stroke="#c9973f" stroke-width="2" stroke-dasharray="6 4"/>`;
    case "lamppost":
      return `<circle cx="${cx}" cy="${cy}" r="${S * 0.16}" fill="#2b2b2b" stroke="#111" stroke-width="2"/><circle cx="${cx}" cy="${cy}" r="${S * 0.08}" fill="#ffd98a"/>`;
    case "bollard":
      return `<circle cx="${cx}" cy="${cy}" r="${S * 0.18}" fill="#3a3632" stroke="#151312" stroke-width="2"/><circle cx="${cx - 2}" cy="${cy - 2}" r="${S * 0.07}" fill="#6a645c"/>`;
    case "rope":
      return [0.3, 0.22, 0.14, 0.06].map((k) => `<circle cx="${cx}" cy="${cy}" r="${S * k}" fill="none" stroke="#b49a6a" stroke-width="4"/>`).join("") + `<circle cx="${cx}" cy="${cy}" r="${S * 0.33}" fill="none" stroke="${ink}" stroke-width="1"/>`;
    case "net": {
      let o = `<rect x="${X + 4}" y="${Y + 8}" width="${W - 8}" height="${H - 16}" fill="#6b6a4f" fill-opacity="0.35" stroke="#2f2e22" stroke-width="2"/>`;
      for (let i = 1; i < (W - 8) / 10; i++) o += `<path d="M${X + 4 + i * 10} ${Y + 8}v${H - 16}" stroke="#c8c3a0" stroke-opacity="0.6" stroke-width="1"/>`;
      for (let j = 1; j < (H - 16) / 10; j++) o += `<path d="M${X + 4} ${Y + 8 + j * 10}h${W - 8}" stroke="#c8c3a0" stroke-opacity="0.6" stroke-width="1"/>`;
      return o;
    }
    case "boat": {
      const turned = d.turn === 1 || d.turn === 3;
      const L = turned ? H : W;
      const B = turned ? W : H;
      const hull = `M${-L / 2 + 6} 0Q${-L / 2 + 10} ${-B / 2 + 6} ${-L / 8} ${-B / 2 + 6}L${L / 4} ${-B / 2 + 8}Q${L / 2 - 2} ${-B / 4} ${L / 2 - 2} 0Q${L / 2 - 2} ${B / 4} ${L / 4} ${B / 2 - 8}L${-L / 8} ${B / 2 - 6}Q${-L / 2 + 10} ${B / 2 - 6} ${-L / 2 + 6} 0Z`;
      let seats = "";
      for (let i = -1; i <= 1; i++) seats += `<rect x="${(i * L) / 5 - 4}" y="${-B / 2 + 12}" width="8" height="${B - 24}" fill="#5e4129"/>`;
      return `<g transform="translate(${cx} ${cy}) rotate(${turned ? 90 : 0})"><path d="${hull}" fill="#000" opacity="0.35" transform="translate(5 7)" filter="url(#blur2)"/><path d="${hull}" fill="#7f5f3d" stroke="${ink}" stroke-width="3"/><path d="${hull}" fill="none" stroke="#a98657" stroke-width="2" transform="scale(0.82)"/>${seats}</g>`;
    }
    case "trapdoor":
      return `<rect x="${X + 8}" y="${Y + 8}" width="${W - 16}" height="${H - 16}" fill="#5b3c22" stroke="${ink}" stroke-width="3"/><path d="M${X + 8} ${cy}h${W - 16}" stroke="${ink}" stroke-width="2"/><circle cx="${cx}" cy="${cy + 10}" r="6" fill="none" stroke="#9a9488" stroke-width="2.5"/>`;
    case "chest":
      return `<rect x="${X + S * 0.18}" y="${Y + S * 0.26}" width="${W - S * 0.36}" height="${H - S * 0.52}" rx="3" fill="#6a4426" stroke="${ink}" stroke-width="2.5"/><path d="M${X + S * 0.18} ${cy}h${W - S * 0.36}" stroke="#c9973f" stroke-width="3"/><rect x="${cx - 4}" y="${cy - 5}" width="8" height="10" fill="#c9973f"/>`;
    case "brazier":
      return `<circle cx="${cx}" cy="${cy}" r="${S * 0.32}" fill="#3a3430" stroke="#151210" stroke-width="2.5"/><circle cx="${cx}" cy="${cy}" r="${S * 0.22}" fill="#e0782c" filter="url(#blur2)"/><circle cx="${cx}" cy="${cy}" r="${S * 0.1}" fill="#ffe1a0"/>`;
    case "lens":
      return `<rect x="${X + 6}" y="${Y + 6}" width="${W - 12}" height="${H - 12}" rx="6" fill="#4a3424" stroke="${ink}" stroke-width="2"/><circle cx="${cx}" cy="${cy}" r="${S * 0.3}" fill="#bfe0e6" stroke="#c9973f" stroke-width="4"/>${[0.22, 0.14, 0.07].map((k) => `<circle cx="${cx}" cy="${cy}" r="${S * k}" fill="none" stroke="#ffffff" stroke-opacity="0.7" stroke-width="1.5"/>`).join("")}`;
    case "rubble": {
      let o = "";
      for (let i = 0; i < 7; i++) o += `<circle cx="${r1(X + 8 + rand() * (W - 16))}" cy="${r1(Y + 8 + rand() * (H - 16))}" r="${r1(3 + rand() * 7)}" fill="${shade("#6a6258", (rand() - 0.5) * 0.4)}" stroke="#231f1b" stroke-width="1.2"/>`;
      return o;
    }
    case "sacks":
      return [
        [-0.18, -0.12],
        [0.18, -0.08],
        [0, 0.18],
      ]
        .map(([dx, dy]) => `<ellipse cx="${r1(cx + dx! * S)}" cy="${r1(cy + dy! * S)}" rx="${S * 0.2}" ry="${S * 0.16}" fill="${shade("#b39a70", (rand() - 0.5) * 0.2)}" stroke="${ink}" stroke-width="2"/>`)
        .join("");
    case "glow":
      return `<circle cx="${cx - 10}" cy="${cy - 6}" r="5" fill="#9fe6d6"/><circle cx="${cx + 8}" cy="${cy + 4}" r="4" fill="#9fe6d6"/><circle cx="${cx + 2}" cy="${cy - 14}" r="3" fill="#c8f4ea"/>`;
    case "tree": {
      const R = Math.min(W, H) * 0.5;
      let o = `<circle cx="${cx + 6}" cy="${cy + 8}" r="${r1(R * 0.95)}" fill="#000" opacity="0.35" filter="url(#blur2)"/>`;
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + rand();
        o += `<circle cx="${r1(cx + Math.cos(a) * R * 0.45)}" cy="${r1(cy + Math.sin(a) * R * 0.45)}" r="${r1(R * (0.42 + rand() * 0.12))}" fill="${shade("#3f6a2e", (rand() - 0.5) * 0.25)}" stroke="#1f3417" stroke-width="2"/>`;
      }
      return o + `<circle cx="${cx - R * 0.15}" cy="${cy - R * 0.2}" r="${r1(R * 0.4)}" fill="#5c8a3e"/><circle cx="${cx - R * 0.25}" cy="${cy - R * 0.3}" r="${r1(R * 0.18)}" fill="#76a24f"/>`;
    }
    case "pine": {
      const R = Math.min(W, H) * 0.48;
      let o = `<circle cx="${cx + 5}" cy="${cy + 7}" r="${r1(R)}" fill="#000" opacity="0.35" filter="url(#blur2)"/>`;
      for (const [k, tone] of [[1, "#1f3f2c"], [0.7, "#2c5a3c"], [0.4, "#3f7a4f"]] as const) {
        let d = "";
        for (let i = 0; i < 18; i++) {
          const a = (i / 18) * Math.PI * 2;
          const rr = R * k * (i % 2 ? 0.62 : 1);
          d += `${i ? "L" : "M"}${r1(cx + Math.cos(a) * rr)} ${r1(cy + Math.sin(a) * rr)}`;
        }
        o += `<path d="${d}Z" fill="${tone}" stroke="#14261a" stroke-width="1.5"/>`;
      }
      return o;
    }
    case "bush": {
      let o = "";
      for (const [dx, dy] of [[-8, 2], [7, 4], [0, -7]] as const) o += `<circle cx="${cx + dx}" cy="${cy + dy}" r="${S * 0.22}" fill="${shade("#4a6e2e", (rand() - 0.5) * 0.3)}" stroke="#22361a" stroke-width="1.5"/>`;
      return o + `<circle cx="${cx - 5}" cy="${cy - 2}" r="2.5" fill="#c93d62"/><circle cx="${cx + 6}" cy="${cy + 5}" r="2.5" fill="#c93d62"/>`;
    }
    case "boulder":
      return `<path d="M${X + W * 0.15} ${Y + H * 0.6}L${X + W * 0.25} ${Y + H * 0.2}L${X + W * 0.6} ${Y + H * 0.12}L${X + W * 0.88} ${Y + H * 0.42}L${X + W * 0.78} ${Y + H * 0.85}L${X + W * 0.35} ${Y + H * 0.9}Z" fill="#77716b" stroke="${ink}" stroke-width="2.5"/><path d="M${X + W * 0.25} ${Y + H * 0.2}L${X + W * 0.6} ${Y + H * 0.12}L${X + W * 0.5} ${Y + H * 0.45}L${X + W * 0.3} ${Y + H * 0.5}Z" fill="#938d86"/>`;
    case "campfire": {
      let o = "";
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        o += `<circle cx="${r1(cx + Math.cos(a) * S * 0.3)}" cy="${r1(cy + Math.sin(a) * S * 0.3)}" r="${r1(S * 0.08)}" fill="#6d675e" stroke="${ink}" stroke-width="1"/>`;
      }
      return o + `<path d="M${cx - S * 0.18} ${cy + S * 0.1}L${cx + S * 0.18} ${cy - S * 0.1}M${cx - S * 0.18} ${cy - S * 0.1}L${cx + S * 0.18} ${cy + S * 0.1}" stroke="#4a3220" stroke-width="5" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="${S * 0.16}" fill="#f0a040" filter="url(#blur2)"/><circle cx="${cx}" cy="${cy}" r="${S * 0.08}" fill="#ffd98a"/>`;
    }
    case "tent":
      return `<path d="M${X + 4} ${Y + H - 4}L${cx} ${Y + 4}L${X + W - 4} ${Y + H - 4}Z" fill="#a8946a" stroke="${ink}" stroke-width="2.5"/><path d="M${cx} ${Y + 4}L${cx} ${Y + H - 4}" stroke="#6e5c3c" stroke-width="2"/><path d="M${cx - 6} ${Y + H - 4}L${cx} ${Y + H * 0.55}L${cx + 6} ${Y + H - 4}Z" fill="#2a1d14"/>`;
    case "well":
      return `<circle cx="${cx}" cy="${cy}" r="${S * 0.42}" fill="#77716b" stroke="${ink}" stroke-width="2.5"/><circle cx="${cx}" cy="${cy}" r="${S * 0.27}" fill="#123039" stroke="#3f3a35" stroke-width="2"/><path d="M${cx - S * 0.45} ${cy}H${cx + S * 0.45}" stroke="#5a3d26" stroke-width="4"/>`;
    case "fence": {
      const along = W >= H;
      let o = along ? `<path d="M${X} ${cy - 4}H${X + W}M${X} ${cy + 4}H${X + W}" stroke="#6e4b2e" stroke-width="3"/>` : `<path d="M${cx - 4} ${Y}V${Y + H}M${cx + 4} ${Y}V${Y + H}" stroke="#6e4b2e" stroke-width="3"/>`;
      const n = Math.round((along ? W : H) / (S / 2));
      for (let i = 0; i <= n; i++) o += along ? `<rect x="${r1(X + (i * W) / n - 3)}" y="${cy - 7}" width="6" height="14" fill="#5a3d26" stroke="${ink}" stroke-width="1"/>` : `<rect x="${cx - 7}" y="${r1(Y + (i * H) / n - 3)}" width="14" height="6" fill="#5a3d26" stroke="${ink}" stroke-width="1"/>`;
      return o;
    }
    case "cart":
      return `<rect x="${X + 8}" y="${Y + 10}" width="${W - 16}" height="${H - 20}" rx="3" fill="#8a6440" stroke="${ink}" stroke-width="2.5"/><path d="M${X + 14} ${Y + 10}V${Y + H - 10}M${X + W - 14} ${Y + 10}V${Y + H - 10}" stroke="#5a3d26" stroke-width="2"/><rect x="${X + W * 0.25}" y="${Y + 2}" width="10" height="${H - 4}" rx="2" fill="#3b2a1c"/><rect x="${X + W * 0.7}" y="${Y + 2}" width="10" height="${H - 4}" rx="2" fill="#3b2a1c"/>`;
    case "statue":
      return `<rect x="${X + 6}" y="${Y + 6}" width="${W - 12}" height="${H - 12}" fill="#8a847a" stroke="${ink}" stroke-width="2.5"/><circle cx="${cx}" cy="${cy}" r="${S * 0.24}" fill="#b0aaa0" stroke="#4a4640" stroke-width="2"/><circle cx="${cx}" cy="${cy - S * 0.05}" r="${S * 0.1}" fill="#cfc9bf"/>`;
    case "grave":
      return `<rect x="${X + W * 0.3}" y="${Y + 6}" width="${W * 0.4}" height="${H * 0.25}" rx="6" fill="#8a847a" stroke="${ink}" stroke-width="2"/><rect x="${X + W * 0.28}" y="${Y + H * 0.35}" width="${W * 0.44}" height="${H * 0.55}" fill="#5a4836" stroke="#3a2c22" stroke-width="1.5"/>`;
  }
}

// ---------- pictures for the table display ----------

export type DemoArt = "harbour" | "cistern";
export const ART_SIZE = { width: 1600, height: 900 };

/** A picture for the table display, as an SVG document: silhouettes and light, no text. */
export function artSvg(kind: DemoArt): string {
  const { width: W, height: H } = ART_SIZE;
  const rand = seeded(kind === "harbour" ? 31 : 47);
  const body = kind === "harbour" ? harbourArt(W, H, rand) : cisternArt(W, H, rand);
  const grain = `<filter id="g" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="5"/><feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.2 0.6"/></filter>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${grain}${body.defs}</defs>${body.svg}<rect width="${W}" height="${H}" filter="url(#g)" opacity="0.35"/></svg>`;
}

function harbourArt(W: number, H: number, rand: () => number): { defs: string; svg: string } {
  const horizon = H * 0.6;
  const defs = `
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#241a2e"/><stop offset="0.55" stop-color="#7a3f4a"/><stop offset="0.85" stop-color="#d7864a"/><stop offset="1" stop-color="#f0b768"/></linearGradient>
<linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a3a44"/><stop offset="0.3" stop-color="#2b2a3a"/><stop offset="1" stop-color="#121521"/></linearGradient>
<radialGradient id="sun" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ffe3a6"/><stop offset="0.3" stop-color="#f6b25e" stop-opacity="0.8"/><stop offset="1" stop-color="#f6b25e" stop-opacity="0"/></radialGradient>`;
  let svg = `<rect width="${W}" height="${horizon}" fill="url(#sky)"/>`;
  svg += `<circle cx="${W * 0.62}" cy="${horizon - 10}" r="260" fill="url(#sun)"/>`;
  // Long clouds lit from below.
  for (let i = 0; i < 7; i++) {
    const y = 80 + rand() * horizon * 0.55;
    const x = rand() * W;
    const w = 220 + rand() * 360;
    svg += `<ellipse cx="${r1(x)}" cy="${r1(y)}" rx="${r1(w)}" ry="${r1(10 + rand() * 14)}" fill="#f0a070" opacity="${r1(0.12 + rand() * 0.18)}"/>`;
  }
  svg += `<rect y="${horizon}" width="${W}" height="${H - horizon}" fill="url(#sea)"/>`;
  // The sun's path on the water.
  for (let i = 0; i < 40; i++) {
    const y = horizon + 6 + i * i * 0.18;
    const w = 20 + i * 5 + rand() * 30;
    svg += `<rect x="${r1(W * 0.62 - w / 2 + (rand() - 0.5) * 40)}" y="${r1(y)}" width="${r1(w)}" height="2.5" fill="#f6c27a" opacity="${r1(0.55 - i * 0.012)}"/>`;
  }
  // The headland and the dark lighthouse on the left.
  svg += `<path d="M0 ${horizon - 40}C120 ${horizon - 120} 240 ${horizon - 140} 330 ${horizon - 90}C380 ${horizon - 60} 420 ${horizon - 20} 470 ${horizon}L0 ${horizon}Z" fill="#1a1420"/>`;
  svg += `<path d="M190 ${horizon - 128}L204 ${horizon - 330}L236 ${horizon - 330}L250 ${horizon - 128}Z" fill="#1a1420"/>`;
  svg += `<rect x="196" y="${horizon - 372}" width="48" height="42" fill="#1a1420"/><path d="M190 ${horizon - 372}L220 ${horizon - 404}L250 ${horizon - 372}Z" fill="#1a1420"/>`;
  svg += `<rect x="206" y="${horizon - 364}" width="28" height="26" fill="#3a2c38"/>`;
  // The town on the right: roofs, chimneys and a few lit windows.
  let x = 760;
  let roofs = "";
  let windows = "";
  while (x < W + 40) {
    const w = 60 + rand() * 90;
    const h = 70 + rand() * 110;
    const top = horizon - h;
    roofs += `<path d="M${r1(x)} ${horizon}V${r1(top)}L${r1(x + w / 2)} ${r1(top - 30 - rand() * 30)}L${r1(x + w)} ${r1(top)}V${horizon}Z"/>`;
    if (rand() < 0.5) roofs += `<rect x="${r1(x + w * 0.7)}" y="${r1(top - 44)}" width="10" height="30"/>`;
    if (rand() < 0.7) windows += `<rect x="${r1(x + w * 0.3)}" y="${r1(top + 24 + rand() * 30)}" width="9" height="12" fill="#ffc96b" opacity="0.85"/>`;
    x += w - 4;
  }
  svg += `<g fill="#1d1622">${roofs}</g>${windows}`;
  // A quay, and masts of ships at anchor.
  svg += `<rect x="700" y="${horizon - 6}" width="${W - 700}" height="22" fill="#16111b"/>`;
  for (const [mx, mh] of [
    [560, 260],
    [640, 200],
    [1180, 280],
    [1300, 230],
  ] as const) {
    svg += `<path d="M${mx - 70} ${horizon + 6}Q${mx} ${horizon + 34} ${mx + 70} ${horizon + 6}Z" fill="#120e16"/><rect x="${mx - 3}" y="${horizon - mh}" width="6" height="${mh + 8}" fill="#120e16"/><path d="M${mx - 50} ${horizon - mh * 0.7}H${mx + 50}" stroke="#120e16" stroke-width="4"/><path d="M${mx} ${horizon - mh}L${mx + 90} ${horizon}M${mx} ${horizon - mh}L${mx - 80} ${horizon}" stroke="#120e16" stroke-width="1.5"/>`;
  }
  // Gulls.
  for (let i = 0; i < 5; i++) {
    const gx = 500 + rand() * 600;
    const gy = 120 + rand() * 200;
    svg += `<path d="M${r1(gx - 14)} ${r1(gy)}q7 -8 14 0q7 -8 14 0" stroke="#20161f" stroke-width="2.5" fill="none"/>`;
  }
  return { defs, svg };
}

function cisternArt(W: number, H: number, rand: () => number): { defs: string; svg: string } {
  const defs = `
<radialGradient id="fire" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ffd58a" stop-opacity="0.9"/><stop offset="0.4" stop-color="#e57a2e" stop-opacity="0.35"/><stop offset="1" stop-color="#e57a2e" stop-opacity="0"/></radialGradient>
<radialGradient id="lensglow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#e6fbff" stop-opacity="0.95"/><stop offset="0.35" stop-color="#8fd3df" stop-opacity="0.4"/><stop offset="1" stop-color="#8fd3df" stop-opacity="0"/></radialGradient>
<linearGradient id="dark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d0b0e"/><stop offset="1" stop-color="#1c1714"/></linearGradient>
<linearGradient id="pool" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16323a"/><stop offset="1" stop-color="#081418"/></linearGradient>`;
  const floor = H * 0.7;
  let svg = `<rect width="${W}" height="${H}" fill="url(#dark)"/>`;
  // Receding arches.
  for (let k = 0; k < 4; k++) {
    const s = 1 - k * 0.2;
    const w = W * 0.9 * s;
    const h = H * 0.85 * s;
    const left = (W - w) / 2;
    const top = floor - h;
    const tone = shade("#4a3f36", -0.18 * k);
    svg += `<path d="M${r1(left)} ${r1(floor)}V${r1(top + h * 0.4)}Q${r1(W / 2)} ${r1(top - h * 0.2)} ${r1(left + w)} ${r1(top + h * 0.4)}V${r1(floor)}H${r1(left + w - 60 * s)}V${r1(top + h * 0.45)}Q${r1(W / 2)} ${r1(top - h * 0.05)} ${r1(left + 60 * s)} ${r1(top + h * 0.45)}V${r1(floor)}Z" fill="${tone}"/>`;
  }
  // Stone courses on the nearest arch.
  for (let i = 0; i < 14; i++) {
    const y = 120 + i * 40;
    svg += `<path d="M${r1(W * 0.05)} ${y}h${r1(W * 0.04 + rand() * 10)}M${r1(W * 0.91)} ${y}h${r1(W * 0.04)}" stroke="#2a231e" stroke-width="2"/>`;
  }
  // The pool and its reflections.
  svg += `<rect y="${floor}" width="${W}" height="${H - floor}" fill="url(#pool)"/>`;
  svg += `<rect x="${W * 0.05}" y="${floor - 10}" width="${W * 0.9}" height="14" fill="#5a4c40"/>`;
  for (let i = 0; i < 26; i++) {
    const y = floor + 14 + i * 9;
    const w = 40 + rand() * 120;
    svg += `<rect x="${r1(W * 0.5 - w / 2 + (rand() - 0.5) * 60)}" y="${r1(y)}" width="${r1(w)}" height="2" fill="#bfe8ef" opacity="${r1(0.4 - i * 0.012)}"/>`;
  }
  // Two braziers, and the great lens on its frame between them.
  for (const bx of [W * 0.2, W * 0.8]) {
    svg += `<circle cx="${r1(bx)}" cy="${floor - 120}" r="200" fill="url(#fire)"/><path d="M${r1(bx - 40)} ${floor - 100}h80l-20 30h-40Z" fill="#1d1916"/><rect x="${r1(bx - 6)}" y="${floor - 70}" width="12" height="60" fill="#1d1916"/>`;
    svg += `<path d="M${r1(bx - 26)} ${floor - 100}Q${r1(bx - 10)} ${floor - 170} ${r1(bx)} ${floor - 150}Q${r1(bx + 10)} ${floor - 190} ${r1(bx + 26)} ${floor - 100}Z" fill="#f6a24a"/>`;
  }
  const lx = W / 2;
  const ly = floor - 170;
  svg += `<circle cx="${lx}" cy="${ly}" r="230" fill="url(#lensglow)"/>`;
  svg += `<path d="M${lx - 130} ${floor}L${lx - 90} ${ly + 40}M${lx + 130} ${floor}L${lx + 90} ${ly + 40}" stroke="#1d1916" stroke-width="14"/>`;
  svg += `<circle cx="${lx}" cy="${ly}" r="104" fill="#9fd0d9" fill-opacity="0.35" stroke="#c9973f" stroke-width="12"/>`;
  for (const k of [84, 64, 44, 24]) svg += `<circle cx="${lx}" cy="${ly}" r="${k}" fill="none" stroke="#ffffff" stroke-opacity="0.55" stroke-width="3"/>`;
  return { defs, svg };
}

/** One thing from the map maker's palette, drawn on a plain floor square: its button's picture. */
export function decorPreview(kind: Decor["kind"], look: DemoLayout["look"] = "town"): string {
  const S = 64;
  const d: Decor = { kind, x: 0, y: 0 };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}"><defs>${filters(S)}</defs><rect width="${S}" height="${S}" fill="${look === "town" ? GROUND["="] : GROUND[","]}"/>${decor(d, S, seeded(3))}</svg>`;
}
