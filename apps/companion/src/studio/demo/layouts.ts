/**
 * The demo campaign's two maps, as plans of squares. One plan drives everything about a map: the picture drawn
 * from it (draw.ts), the wall squares and doors that block sight, the lights and the pins, so what the DM sees
 * drawn and what blocks the party's view always match. Pure data: no browser needed.
 *
 * Plan letters:
 *   #  wall: a building's wall in town, solid rock underground (blocks sight)
 *   o  stone pillar (blocks sight)
 *   D  door (blocks sight while closed)
 *   =  wooden floor indoors     p  pier planks over water     q  quay stones
 *   c  cobbled street           a  packed-earth alley         ~  water
 *   .  flagstones               ,  cave floor                 S  stairs
 */
import type { Light, Pin } from "@mimicbox/table";

export type Terrain = "#" | "o" | "D" | "=" | "p" | "q" | "c" | "a" | "~" | "." | "," | "S" | "g" | "s" | "n" | "l";
export const TERRAINS: readonly Terrain[] = ["#", "o", "D", "=", "p", "q", "c", "a", "~", ".", ",", "S", "g", "s", "n", "l"];
/** Squares that block sight. Doors block too, but only while closed. */
export const BLOCKS_SIGHT: readonly Terrain[] = ["#", "o"];
/** Squares a creature can stand on. */
export const STANDABLE: readonly Terrain[] = ["D", "=", "p", "q", "c", "a", ".", ",", "S"];

export type DecorKind =
  | "crate"
  | "barrel"
  | "table"
  | "stool"
  | "counter"
  | "shelf"
  | "bed"
  | "hearth"
  | "rug"
  | "lamppost"
  | "bollard"
  | "rope"
  | "net"
  | "boat"
  | "trapdoor"
  | "desk"
  | "chest"
  | "brazier"
  | "lens"
  | "rubble"
  | "sacks"
  | "glow"
  | "tree"
  | "pine"
  | "bush"
  | "boulder"
  | "campfire"
  | "tent"
  | "well"
  | "fence"
  | "cart"
  | "statue"
  | "grave";

/** Every kind of thing the maps can show, in the map maker's order. */
export const DECOR_KINDS: readonly DecorKind[] = ["crate", "barrel", "sacks", "chest", "table", "stool", "desk", "counter", "shelf", "bed", "rug", "hearth", "brazier", "lamppost", "trapdoor", "rubble", "bollard", "rope", "net", "boat", "lens", "glow", "tree", "pine", "bush", "boulder", "campfire", "tent", "well", "fence", "cart", "statue", "grave"];

/** Something drawn on the map, in squares from the top left: w and h in squares too (default 1). */
export interface Decor {
  kind: DecorKind;
  x: number;
  y: number;
  w?: number;
  h?: number;
  /** Quarter turns, clockwise. */
  turn?: 0 | 1 | 2 | 3;
}

export interface DemoLayout {
  /** The demo's maps by name; a map from the map maker has its own. */
  key: string;
  /** The seed its drawing's random details grow from, so a map looks the same each time it's drawn. */
  seed?: number;
  name: string;
  /** "town" draws walls as timber and plaster; "under" as rock. */
  look: "town" | "under";
  /** Pixels per square. */
  cell: number;
  plan: string[];
  decor: Decor[];
  lights: Omit<Light, "id">[];
  pins: Omit<Pin, "id">[];
  dark: boolean;
  /** Reveal squares as the party sees them: radius in squares, 0 for no limit. */
  explore: number;
}

export const DOCKS: DemoLayout = {
  key: "docks",
  name: "Netmender's Row",
  look: "town",
  cell: 64,
  plan: [
    "#######a########a###########",
    "#=====#a#======#a#=====##==#",
    "#=====#a#======#a#=====##==#",
    "#=====#a#======#a#=====##==#",
    "#=====#a#======#a#=====##==#",
    "###D###a##D#####a###D####D##",
    "cccccccccccccccccccccccccccc",
    "cccccccccccccccccccccccccccc",
    "cccccccccccccccccccccccccccc",
    "cccccccccccccccccccccccccccc",
    "cccccccccccccccccccccccccccc",
    "qqqqqqqqqqqqqqqqqqqqqqqqqqqq",
    "~~~pp~~~~~pppppp~~~~~~pp~~~~",
    "~~~pp~~~~~pppppp~~~~~~pp~~~~",
    "~~~pp~~~~~~~pp~~~~~~~~pp~~~~",
    "~~~pp~~~~~~~pp~~~~~~~~pp~~~~",
    "~~~pp~~~~~~~pp~~~~~~~~pp~~~~",
    "~~~~~~~~~~~~~~~~~~~~~~~~~~~~",
  ],
  decor: [
    // The harbour office: a desk, a chart table and a bench.
    { kind: "rug", x: 2, y: 2, w: 3, h: 2 },
    { kind: "desk", x: 2, y: 1, w: 2, h: 1 },
    { kind: "shelf", x: 5, y: 1, w: 1, h: 3 },
    { kind: "chest", x: 1, y: 4 },
    // Venn's chandlery: a counter, shelves of lamp oil and rope, and the trapdoor behind the counter.
    { kind: "shelf", x: 9, y: 1, w: 4, h: 1 },
    { kind: "counter", x: 9, y: 3, w: 3, h: 1 },
    { kind: "barrel", x: 14, y: 1 },
    { kind: "barrel", x: 14, y: 2 },
    { kind: "sacks", x: 9, y: 4 },
    { kind: "trapdoor", x: 13, y: 3 },
    // The Gull and Anchor: a hearth, tables and stools.
    { kind: "hearth", x: 19, y: 1, w: 2, h: 1 },
    { kind: "table", x: 18, y: 3 },
    { kind: "stool", x: 18, y: 2 },
    { kind: "stool", x: 18, y: 4 },
    { kind: "table", x: 21, y: 3 },
    { kind: "stool", x: 22, y: 3 },
    { kind: "stool", x: 21, y: 4 },
    { kind: "barrel", x: 22, y: 1 },
    // The warehouse, stacked full.
    { kind: "crate", x: 25, y: 1 },
    { kind: "crate", x: 26, y: 1 },
    { kind: "crate", x: 26, y: 2 },
    { kind: "sacks", x: 25, y: 3 },
    { kind: "crate", x: 26, y: 4 },
    // The street: lamps, crates where the bandits hide, nets drying.
    { kind: "lamppost", x: 5, y: 6 },
    { kind: "lamppost", x: 14, y: 6 },
    { kind: "lamppost", x: 23, y: 6 },
    { kind: "crate", x: 17, y: 6 },
    { kind: "crate", x: 18, y: 6 },
    { kind: "crate", x: 17, y: 7 },
    { kind: "barrel", x: 15, y: 6 },
    { kind: "barrel", x: 8, y: 6 },
    { kind: "net", x: 1, y: 9, w: 3, h: 1 },
    { kind: "net", x: 24, y: 9, w: 3, h: 1 },
    { kind: "barrel", x: 11, y: 10 },
    { kind: "crate", x: 20, y: 10 },
    // The quay and the water: bollards, rope and boats tied up.
    { kind: "bollard", x: 2, y: 11 },
    { kind: "bollard", x: 9, y: 11 },
    { kind: "bollard", x: 17, y: 11 },
    { kind: "bollard", x: 25, y: 11 },
    { kind: "rope", x: 6, y: 11 },
    { kind: "rope", x: 20, y: 11 },
    { kind: "crate", x: 14, y: 12 },
    { kind: "boat", x: 6, y: 13, w: 4, h: 2 },
    { kind: "boat", x: 16, y: 14, w: 5, h: 2 },
    { kind: "boat", x: 24, y: 13, w: 2, h: 3, turn: 1 },
  ],
  lights: [
    { x: 5, y: 6, radius: 6 },
    { x: 14, y: 6, radius: 6 },
    { x: 23, y: 6, radius: 6 },
  ],
  pins: [
    { x: 3, y: 6, label: "Harbour office", layer: "players" },
    { x: 10, y: 6, label: "Venn's chandlery", layer: "players" },
    { x: 20, y: 6, label: "The Gull and Anchor", layer: "players" },
    { x: 16, y: 1, label: "Ambush: bandits wait here", layer: "dm" },
    { x: 13, y: 3, label: "Trapdoor to the cistern", layer: "dm" },
  ],
  dark: false,
  explore: 0,
};

export const CISTERN: DemoLayout = {
  key: "cistern",
  name: "The old cistern",
  look: "under",
  cell: 64,
  plan: [
    "########################",
    "#SS...############.....#",
    "#SS...##......##.#.....#",
    "#.....##......##.D.....#",
    "##.#####......##.#.....#",
    "##.#######.#####.#.....#",
    "##D#######D#####D#######",
    "##................######",
    "##...o...o.....o..######",
    "##................######",
    "##....~~~~~.......######",
    "##....~~~~~.......#,,###",
    "##...o...o.....o..,,,,,#",
    "##................,,,,,#",
    "#################,,~~~~~",
    "#################,,~~~~~",
    "##################,~~~~~",
    "########################",
  ],
  decor: [
    { kind: "crate", x: 8, y: 2 },
    { kind: "crate", x: 9, y: 2 },
    { kind: "crate", x: 8, y: 3 },
    { kind: "sacks", x: 12, y: 2 },
    { kind: "bed", x: 13, y: 3, h: 2 },
    { kind: "barrel", x: 3, y: 1 },
    { kind: "brazier", x: 7, y: 9 },
    { kind: "brazier", x: 14, y: 10 },
    { kind: "rubble", x: 16, y: 13 },
    { kind: "rubble", x: 3, y: 13 },
    { kind: "chest", x: 22, y: 1 },
    { kind: "chest", x: 22, y: 5 },
    { kind: "lens", x: 20, y: 3 },
    { kind: "glow", x: 21, y: 13 },
    { kind: "boat", x: 19, y: 15, w: 3, h: 1 },
  ],
  lights: [
    { x: 2, y: 2, radius: 3 },
    { x: 7, y: 9, radius: 5 },
    { x: 14, y: 10, radius: 5 },
    { x: 20, y: 3, radius: 3 },
    { x: 21, y: 13, radius: 3 },
  ],
  pins: [
    { x: 2, y: 3, label: "Stairs up to the chandlery", layer: "players" },
    { x: 21, y: 14, label: "Sea cave", layer: "players" },
    { x: 20, y: 3, label: "The lighthouse lens", layer: "dm" },
    { x: 8, y: 10, label: "Crabs in the pool", layer: "dm" },
  ],
  dark: true,
  explore: 0,
};

export const DEMO_LAYOUTS: readonly DemoLayout[] = [DOCKS, CISTERN];

export const planColumns = (l: DemoLayout) => l.plan[0]!.length;
export const planRows = (l: DemoLayout) => l.plan.length;
export const terrainAt = (l: DemoLayout, x: number, y: number): Terrain | null => (l.plan[y]?.[x] as Terrain | undefined) ?? null;

/** Row-major indexes of squares with these terrains. */
function cellsOf(l: DemoLayout, kinds: readonly Terrain[]): number[] {
  const cols = planColumns(l);
  const out: number[] = [];
  l.plan.forEach((row, y) => [...row].forEach((t, x) => kinds.includes(t as Terrain) && out.push(y * cols + x)));
  return out;
}

/** The squares that block sight, as the map stores them. */
export const wallCells = (l: DemoLayout) => cellsOf(l, BLOCKS_SIGHT);
/** The doors, all closed. */
export const doorCells = (l: DemoLayout) => cellsOf(l, ["D"]).map((index) => ({ index, open: false }));

/** A door runs across its square between the walls either side of it: "across" (walls left and right) or "down". */
export function doorRuns(l: DemoLayout, x: number, y: number): "across" | "down" {
  const blocks = (t: Terrain | null) => t === null || BLOCKS_SIGHT.includes(t);
  return blocks(terrainAt(l, x - 1, y)) && blocks(terrainAt(l, x + 1, y)) ? "across" : "down";
}
