/**
 * Tokens drawn on one canvas instead of one styled element each (docs/benchmarks.md). Zooming a map with 200 tokens
 * used to restyle, lay out and repaint 200 elements; now it redraws one canvas. Each token keeps an invisible button
 * over it for pointers, keyboards and screen readers (MapView).
 *
 * The canvas covers what is on screen plus half a screen on every side, so scrolling within that margin needs no
 * redraw. Regions are in image pixels; the canvas itself is placed in screen pixels, like the map's tiles, with no
 * transform, because a canvas inside the zoomed layer is rescaled on every frame the map scrolls.
 */
import type { Figure, Token } from "@mimicbox/table";
import { tokenNumber } from "./figures";

/** A rectangle in image pixels. */
export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Most pixels a token canvas holds (about 32 MB), so a big laptop screen at 2× can't run out of memory. */
export const MAX_CANVAS_PIXELS = 8_000_000;

/** What the map box shows, in image pixels. */
export function visibleRegion(box: { scrollLeft: number; scrollTop: number; clientWidth: number; clientHeight: number }, scale: number, width: number, height: number): Region {
  const w = box.clientWidth ? box.clientWidth / scale : width;
  const h = box.clientHeight ? box.clientHeight / scale : height;
  return { x: box.scrollLeft / scale, y: box.scrollTop / scale, w: Math.min(w, width), h: Math.min(h, height) };
}

/** The region to draw: the visible part plus half its size on every side, kept inside the map. */
export function drawRegion(visible: Region, width: number, height: number): Region {
  const x = Math.max(0, visible.x - visible.w / 2);
  const y = Math.max(0, visible.y - visible.h / 2);
  const x2 = Math.min(width, visible.x + visible.w * 1.5);
  const y2 = Math.min(height, visible.y + visible.h * 1.5);
  return { x, y, w: Math.max(1, x2 - x), h: Math.max(1, y2 - y) };
}

/** Whether `inner` lies inside `outer`, with half a pixel to spare for rounding. */
export function contains(outer: Region, inner: Region): boolean {
  return inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.w <= outer.x + outer.w + 0.5 && inner.y + inner.h <= outer.y + outer.h + 0.5;
}

/** Canvas pixels per image pixel: the zoom times the screen's density, lowered if the canvas would be too big. */
export function canvasDensity(region: Region, scale: number, devicePixelRatio: number): number {
  const k = scale * Math.min(2, Math.max(1, devicePixelRatio || 1));
  const pixels = region.w * k * region.h * k;
  return pixels > MAX_CANVAS_PIXELS ? k * Math.sqrt(MAX_CANVAS_PIXELS / pixels) : k;
}

export interface PlacedToken {
  token: Token;
  /** Centre, in image pixels. */
  cx: number;
  cy: number;
}

export interface TokenLook {
  /** Cell size, in image pixels. */
  size: number;
  /** The map's zoom: screen pixels per image pixel. */
  scale: number;
  activeTokenId: string | null;
  /** The display font's family, from --font-display. */
  font: string;
  /** The turn colour, from the theme. */
  brass: string;
  /** Condition names by token id (tokenConditions): a token with any gets a marker with their number. */
  conditions?: ReadonlyMap<string, readonly string[]> | null;
  /** The DM's view: creatures' hit points by token id, drawn as a bar under each token. */
  health?: ReadonlyMap<string, { hp: number; max: number }> | null;
  /** A creature's figure drawn at a size in canvas pixels (figures.ts), or null to draw its initials instead. */
  sprite: (figure: Figure, pixels: number) => CanvasImageSource | null;
}

/** The tokens to draw, in drawing order: those touching the region, the acting token last so it sits on top. */
export function tokensToDraw(placed: PlacedToken[], region: Region, size: number, activeTokenId: string | null): PlacedToken[] {
  const reach = size * 0.42 + size * 0.3; // the token and its glow
  const inside = placed.filter((p) => p.cx + reach >= region.x && p.cx - reach <= region.x + region.w && p.cy + reach >= region.y && p.cy - reach <= region.y + region.h);
  const i = inside.findIndex((p) => p.token.id === activeTokenId);
  if (i >= 0) inside.push(...inside.splice(i, 1));
  return inside;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

/** Draws the tokens. Map art looks the same on either theme, apart from the turn colour. */
export function drawTokens(ctx: CanvasRenderingContext2D, placed: PlacedToken[], region: Region, density: number, look: TokenLook): void {
  const { size, scale } = look;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(density, 0, 0, density, -region.x * density, -region.y * density);
  const px = 1 / scale; // one screen pixel, in image pixels
  const shadowScale = density * px; // canvas shadows ignore the transform
  const r = size * 0.42;
  const fontSize = Math.max(10 * px, size * 0.32);
  ctx.font = `700 ${fontSize}px ${look.font}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const { token: t, cx, cy } of tokensToDraw(placed, region, size, look.activeTokenId)) {
    const acting = t.id === look.activeTokenId;
    ctx.globalAlpha = t.hidden ? 0.55 : 1;
    // Its shadow (a soft disc below, no blur: blurring 200 shadows costs more than the rest), then the disc and border.
    ctx.beginPath();
    ctx.arc(cx, cy + 2 * px, r + px, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, r - px, 0, Math.PI * 2);
    ctx.fillStyle = t.color;
    ctx.fill();
    ctx.lineWidth = 2 * px;
    ctx.strokeStyle = acting ? look.brass : "#efe4d2";
    ctx.setLineDash(t.hidden ? [4 * px, 3 * px] : []);
    ctx.stroke();
    ctx.setLineDash([]);
    if (acting) {
      // The turn ring and its glow, outside the disc.
      ctx.shadowColor = "rgba(201, 151, 63, 0.7)";
      ctx.shadowBlur = 18 * shadowScale;
      ctx.beginPath();
      ctx.arc(cx, cy, r + 1.5 * px, 0, Math.PI * 2);
      ctx.lineWidth = 3 * px;
      ctx.strokeStyle = look.brass;
      ctx.stroke();
      ctx.shadowColor = "transparent";
    }
    // Its figure, or its initials.
    const figureSize = r * 1.22;
    const art = t.figure ? look.sprite(t.figure, figureSize * density) : null;
    if (art) ctx.drawImage(art, cx - figureSize / 2, cy - figureSize / 2, figureSize, figureSize);
    else {
      ctx.fillStyle = "#241a26";
      ctx.font = `700 ${fontSize}px ${look.font}`;
      ctx.fillText(initials(t.name), cx, cy + fontSize * 0.04);
    }
    // Its number, as in Bandit 2, on a badge at the lower right: several creatures can share a figure.
    const n = tokenNumber(t.name);
    if (n) {
      const br = Math.max(8 * px, r * 0.38);
      const bx = cx + r * 0.68;
      const by = cy + r * 0.68;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fillStyle = "#efe4d2";
      ctx.fill();
      ctx.lineWidth = px;
      ctx.strokeStyle = "#241a26";
      ctx.stroke();
      ctx.fillStyle = "#241a26";
      ctx.font = `700 ${br * (n.length > 1 ? 1.05 : 1.3)}px ${look.font}`;
      ctx.fillText(n, bx, by + br * 0.06);
    }
    // Its hit points, for the DM: a bar under the token, its length the share left. The token's button says the numbers.
    const health = look.health?.get(t.id);
    if (health && health.max > 0) {
      const share = Math.max(0, Math.min(1, health.hp / health.max));
      const w = r * 1.7;
      const h = Math.max(4 * px, r * 0.16);
      const x = cx - w / 2;
      const y = cy + r + 2 * px;
      ctx.fillStyle = "#241a26";
      ctx.fillRect(x - px, y - px, w + 2 * px, h + 2 * px);
      ctx.fillStyle = share > 0.5 ? "#6fbf73" : share > 0.25 ? "#e6b55a" : "#e4572e";
      ctx.fillRect(x, y, w * share, h);
    }
    // How many conditions it has, on a dark diamond at the upper left: a different place, shape and look from the
    // number badge, and the token's button names each condition, so the colour carries no meaning of its own.
    const conditions = look.conditions?.get(t.id)?.length;
    if (conditions) {
      const d = Math.max(10 * px, r * 0.46);
      const mx = cx - r * 0.68;
      const my = cy - r * 0.68;
      ctx.beginPath();
      ctx.moveTo(mx, my - d);
      ctx.lineTo(mx + d, my);
      ctx.lineTo(mx, my + d);
      ctx.lineTo(mx - d, my);
      ctx.closePath();
      ctx.fillStyle = "#241a26";
      ctx.fill();
      ctx.lineWidth = 1.5 * px;
      ctx.strokeStyle = "#efe4d2";
      ctx.stroke();
      ctx.fillStyle = "#efe4d2";
      ctx.font = `700 ${d * (conditions > 9 ? 0.8 : 1)}px ${look.font}`;
      ctx.fillText(String(conditions), mx, my + d * 0.05);
    }
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
}
