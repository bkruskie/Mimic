/**
 * The figures drawn on creature tokens, one per kind of creature (FIGURES in @mimicbox/table). Original drawings made
 * for Mimic Box from simple shapes, in a 100 by 100 box. Each is a list of layers in drawing order: "ink" layers in
 * the token's dark ink, "disc" layers in the token's own colour, cutting holes such as eyes back out.
 */
import type { Figure } from "@mimicbox/table";

export interface FigureLayer {
  fill: "ink" | "disc";
  /** SVG path data. */
  d: string;
}

const circle = (cx: number, cy: number, r: number) => ellipse(cx, cy, r, r);
const ellipse = (cx: number, cy: number, rx: number, ry: number) => `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;

/** A cog: `teeth` flat-topped teeth between radii `inner` and `outer`. */
function cog(cx: number, cy: number, inner: number, outer: number, teeth: number): string {
  const pts: string[] = [];
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step - Math.PI / 2;
    // Each tooth: up the leading edge, across the top, down the trailing edge, along the root to the next.
    for (const [da, r] of [[-0.3, inner], [-0.2, outer], [0.2, outer], [0.3, inner]] as const) {
      const t = a + da * step * 1.6;
      pts.push(`${(cx + r * Math.cos(t)).toFixed(1)} ${(cy + r * Math.sin(t)).toFixed(1)}`);
    }
  }
  return `M${pts.join("L")}Z`;
}

export const FIGURE_ART: Record<Figure, FigureLayer[]> = {
  // A head and shoulders.
  humanoid: [{ fill: "ink", d: `${circle(50, 32, 16)}M18 90C18 64 33 54 50 54S82 64 82 90Z` }],
  // A paw print.
  beast: [
    {
      fill: "ink",
      d: `M50 50C64 50 76 64 74 76C72 86 62 84 50 84S28 86 26 76C24 64 36 50 50 50Z${ellipse(24, 46, 8, 10)}${ellipse(40, 29, 8, 11)}${ellipse(60, 29, 8, 11)}${ellipse(76, 46, 8, 10)}`,
    },
  ],
  // A skull.
  undead: [
    { fill: "ink", d: "M22 46C22 26 35 14 50 14S78 26 78 46C78 58 72 64 68 66V76H32V66C28 64 22 58 22 46ZM35 80H65V90H35Z" },
    { fill: "disc", d: `${circle(38, 46, 9)}${circle(62, 46, 9)}M50 56L44 68H56ZM44 80H47V90H44ZM53 80H56V90H53Z` },
  ],
  // A horned head with slanted eyes.
  fiend: [
    { fill: "ink", d: `${circle(50, 58, 24)}M32 44C18 38 14 24 20 8C26 24 34 30 44 36ZM68 44C82 38 86 24 80 8C74 24 66 30 56 36Z` },
    { fill: "disc", d: "M36 52L47 58L37 62ZM64 52L53 58L63 62ZM40 72Q50 78 60 72L58 76Q50 80 42 76Z" },
  ],
  // A spread wing.
  dragon: [{ fill: "ink", d: "M12 82C22 52 40 28 72 12L66 30L86 24L74 42L92 44L74 56L88 64L66 66C50 66 30 70 12 82Z" }],
  // A cog.
  construct: [
    { fill: "ink", d: cog(50, 50, 30, 40, 9) },
    { fill: "disc", d: circle(50, 50, 12) },
  ],
  // A dripping blob with two eyes.
  ooze: [
    { fill: "ink", d: "M16 66C16 40 30 24 50 24S84 40 84 66V74C84 80 76 80 76 74V70C76 66 70 66 70 70V84C70 92 60 92 60 84V72C60 68 54 68 54 72V76C54 82 46 82 46 76V72C46 68 40 68 40 72V80C40 86 30 86 30 80V72C30 68 24 68 24 72C24 76 16 76 16 70Z" },
    { fill: "disc", d: `${circle(40, 48, 6)}${circle(60, 46, 7)}` },
  ],
  // A leaf and its vein.
  plant: [
    { fill: "ink", d: "M50 90C20 72 14 38 30 12C50 22 84 36 76 64C72 78 62 86 50 90Z" },
    { fill: "disc", d: "M49 84C46 60 40 40 32 20L35 19C44 38 50 60 53 84Z" },
  ],
  // A flame.
  elemental: [
    { fill: "ink", d: "M50 8C58 28 78 38 78 62C78 80 66 92 50 92S22 80 22 62C22 46 30 38 38 28C40 42 44 48 50 50C46 36 44 22 50 8Z" },
    { fill: "disc", d: "M50 86C42 86 36 80 36 72C36 64 42 58 46 52C48 62 56 64 58 58C62 64 64 68 64 72C64 80 58 86 50 86Z" },
  ],
  // A moth's wings.
  fey: [
    {
      fill: "ink",
      d: "M48 48C36 20 10 12 10 32C10 46 30 52 48 50ZM52 48C64 20 90 12 90 32C90 46 70 52 52 50ZM48 54C36 56 20 64 24 78C28 90 42 82 48 58ZM52 54C64 56 80 64 76 78C72 90 58 82 52 58ZM46 34C46 30 54 30 54 34V80C54 84 46 84 46 80Z",
    },
  ],
  // A towering figure with a club.
  giant: [{ fill: "ink", d: `${circle(44, 17, 10)}M27 30H61L68 64H57L54 92H46L44 68L42 92H34L31 64H20ZM62 44L80 12C83 6 93 9 91 16L69 48Z` }],
  // An eye with tentacles below.
  aberration: [
    { fill: "ink", d: "M12 42C28 18 72 18 88 42C72 66 28 66 12 42ZM30 58C26 72 30 84 20 92C34 90 40 76 38 60ZM50 62C50 76 56 84 48 94C62 90 62 76 58 62ZM70 58C74 72 70 84 80 92C66 90 60 76 62 60Z" },
    { fill: "disc", d: circle(50, 42, 13) },
    { fill: "ink", d: "M50 32C54 36 54 48 50 52C46 48 46 36 50 32Z" },
  ],
  // A halo over two wings.
  celestial: [
    { fill: "ink", d: `${ellipse(50, 16, 18, 7)}M47 34C30 26 10 32 6 52C18 50 16 60 28 58C26 68 36 72 42 64C46 60 48 50 47 34ZM53 34C70 26 90 32 94 52C82 50 84 60 72 58C74 68 64 72 58 64C54 60 52 50 53 34Z${ellipse(50, 60, 6, 26)}` },
    { fill: "disc", d: ellipse(50, 16, 11, 3.5) },
  ],
  // Three claw marks.
  monstrosity: [
    { fill: "ink", d: "M22 14C36 36 40 60 32 88L40 86C50 60 46 36 30 12ZM42 10C56 34 60 60 52 92L60 90C70 62 66 34 50 8ZM62 14C76 36 80 60 72 88L80 86C90 60 86 36 70 12Z" },
  ],
};

/** Drawn figures, by figure and size in pixels. Each is the figure's ink with its holes cut out, so it can be laid
 * over any colour of disc, faded or not. */
const sprites = new Map<string, HTMLCanvasElement>();
let paths: Map<string, Path2D> | null = null;

/** A figure drawn at `pixels` square, made once and kept; null where the browser can't draw one. */
export function figureSprite(figure: Figure, pixels: number): HTMLCanvasElement | null {
  const size = Math.max(4, Math.min(512, Math.round(pixels)));
  const key = `${figure}:${size}`;
  const kept = sprites.get(key);
  if (kept) return kept;
  if (typeof document === "undefined" || typeof Path2D === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  paths ??= new Map();
  ctx.scale(size / 100, size / 100);
  for (const layer of FIGURE_ART[figure]) {
    let path = paths.get(layer.d);
    if (!path) paths.set(layer.d, (path = new Path2D(layer.d)));
    ctx.globalCompositeOperation = layer.fill === "ink" ? "source-over" : "destination-out";
    ctx.fillStyle = "#241a26";
    ctx.fill(path);
  }
  // Zooming makes new sizes; keep the most recent few hundred.
  if (sprites.size > 300) sprites.delete(sprites.keys().next().value!);
  sprites.set(key, canvas);
  return canvas;
}

/** The number at the end of a creature's name, such as the 3 in "Goblin Warrior 3", shown on its token. */
export function tokenNumber(name: string): string | null {
  return /\s(\d{1,3})$/.exec(name.trim())?.[1] ?? null;
}
