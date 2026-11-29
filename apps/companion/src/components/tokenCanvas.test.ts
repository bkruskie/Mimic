import type { Token } from "@mimicbox/table";
import { describe, expect, it } from "vitest";
import { MAX_CANVAS_PIXELS, canvasDensity, contains, drawRegion, drawTokens, initials, tokensToDraw, visibleRegion, type PlacedToken } from "./tokenCanvas";

const token = (id: string, extra: Partial<Token> = {}): Token => ({ id, name: `Token ${id}`, x: 0, y: 0, memberId: null, hidden: false, color: "#D9476B", ...extra }) as Token;

describe("token canvas regions", () => {
  it("turns the map box's scroll and size into image pixels", () => {
    expect(visibleRegion({ scrollLeft: 200, scrollTop: 100, clientWidth: 400, clientHeight: 300 }, 2, 4000, 4000)).toEqual({ x: 100, y: 50, w: 200, h: 150 });
  });

  it("covers the whole map when the box hasn't been laid out", () => {
    expect(visibleRegion({ scrollLeft: 0, scrollTop: 0, clientWidth: 0, clientHeight: 0 }, 0.1, 4000, 3000)).toEqual({ x: 0, y: 0, w: 4000, h: 3000 });
  });

  it("draws half a screen past every side, kept inside the map", () => {
    expect(drawRegion({ x: 1000, y: 1000, w: 400, h: 200 }, 4000, 4000)).toEqual({ x: 800, y: 900, w: 800, h: 400 });
    expect(drawRegion({ x: 0, y: 3900, w: 400, h: 100 }, 4000, 4000)).toEqual({ x: 0, y: 3850, w: 600, h: 150 });
  });

  it("needs no redraw while the screen stays inside the drawn region", () => {
    const drawn = drawRegion({ x: 1000, y: 1000, w: 400, h: 200 }, 4000, 4000);
    expect(contains(drawn, { x: 1150, y: 1050, w: 400, h: 200 })).toBe(true);
    expect(contains(drawn, { x: 1250, y: 1000, w: 400, h: 200 })).toBe(false);
  });

  it("draws at screen resolution, up to twice the pixels, and never past the size limit", () => {
    expect(canvasDensity({ x: 0, y: 0, w: 100, h: 100 }, 1.5, 1)).toBe(1.5);
    expect(canvasDensity({ x: 0, y: 0, w: 100, h: 100 }, 1.5, 3)).toBe(3);
    const big = { x: 0, y: 0, w: 4000, h: 4000 };
    const k = canvasDensity(big, 1, 2);
    expect(big.w * k * big.h * k).toBeCloseTo(MAX_CANVAS_PIXELS, -2);
  });
});

describe("which tokens are drawn", () => {
  const placed: PlacedToken[] = [
    { token: token("a"), cx: 40, cy: 40 },
    { token: token("b"), cx: 1000, cy: 1000 },
    { token: token("c"), cx: 140, cy: 40 },
  ];

  it("leaves out tokens nowhere near the region", () => {
    expect(tokensToDraw(placed, { x: 0, y: 0, w: 300, h: 300 }, 80, null).map((p) => p.token.id)).toEqual(["a", "c"]);
  });

  it("keeps a token just past the edge, whose disc or glow reaches in", () => {
    expect(tokensToDraw(placed, { x: 160, y: 0, w: 300, h: 300 }, 80, null).map((p) => p.token.id)).toEqual(["c"]);
  });

  it("draws the acting token last, on top", () => {
    expect(tokensToDraw(placed, { x: 0, y: 0, w: 300, h: 300 }, 80, "a").map((p) => p.token.id)).toEqual(["c", "a"]);
  });
});

describe("drawing", () => {
  it("draws each token's disc in its colour, its initials, and the turn ring", () => {
    const calls: string[] = [];
    const ctx = new Proxy(
      { canvas: { width: 100, height: 100 } } as Record<string, unknown>,
      {
        get: (target, key: string) => (key in target ? target[key] : (...args: unknown[]) => calls.push(`${key}(${args.join(",")})`)),
        set: (target, key: string, value) => {
          calls.push(`${key}=${value}`);
          target[key] = value;
          return true;
        },
      },
    ) as unknown as CanvasRenderingContext2D;
    const placedTokens: PlacedToken[] = [
      { token: token("a", { name: "Wren Ashdown", color: "#7FA66B" }), cx: 40, cy: 40 },
      { token: token("b", { name: "Goblin", hidden: true }), cx: 120, cy: 40 },
    ];
    drawTokens(ctx, placedTokens, { x: 0, y: 0, w: 200, h: 100 }, 2, { size: 80, scale: 1, activeTokenId: "a", font: "Fraunces", brass: "#c9973f", sprite: () => null });
    expect(calls).toContain("fillStyle=#7FA66B");
    const text = (t: string) => calls.findIndex((c) => c.startsWith(`fillText(${t},`));
    expect(calls[text("WA")]).toMatch(/^fillText\(WA,40,41\.02/);
    expect(calls[text("G")]).toMatch(/^fillText\(G,120,41\.02/);
    expect(calls).toContain("strokeStyle=#c9973f"); // Wren's turn
    expect(calls).toContain("globalAlpha=0.55"); // the goblin is hidden
    expect(calls).toContain("setLineDash(4,3)");
    // The goblin is drawn first; Wren, whose turn it is, last.
    expect(text("G")).toBeLessThan(text("WA"));
  });

  it("draws a creature's figure instead of its initials, and its number on a badge", () => {
    const calls: string[] = [];
    const ctx = new Proxy({ canvas: { width: 100, height: 100 } } as Record<string, unknown>, {
      get: (target, key: string) => (key in target ? target[key] : (...args: unknown[]) => calls.push(`${key}(${args.map(String).join(",")})`)),
      set: (target, key: string, value) => ((target[key] = value), true),
    }) as unknown as CanvasRenderingContext2D;
    const asked: string[] = [];
    const sprite = (figure: string, pixels: number) => (asked.push(`${figure}@${Math.round(pixels)}`), `[${figure}]` as unknown as CanvasImageSource);
    drawTokens(ctx, [{ token: token("a", { name: "Bandit 2", figure: "humanoid" }), cx: 40, cy: 40 }, { token: token("b", { name: "Wren Ashdown" }), cx: 140, cy: 40 }], { x: 0, y: 0, w: 200, h: 100 }, 2, { size: 80, scale: 1, activeTokenId: null, font: "Fraunces", brass: "#c9973f", sprite });
    // The figure fills about 0.6 of the token, in canvas pixels at density 2.
    expect(asked).toEqual(["humanoid@82"]);
    expect(calls.some((c) => c.startsWith("drawImage([humanoid]"))).toBe(true);
    expect(calls.some((c) => c.startsWith("fillText(B,"))).toBe(false);
    expect(calls.some((c) => c.startsWith("fillText(2,"))).toBe(true);
    // A party token has no figure or number: its initials, and no badge.
    expect(calls.some((c) => c.startsWith("fillText(WA,"))).toBe(true);
    expect(calls.filter((c) => c.startsWith("fillText(")).length).toBe(2);
  });

  it("marks a token with conditions with their number at the upper left, apart from its number badge", () => {
    const calls: string[] = [];
    const ctx = new Proxy({ canvas: { width: 100, height: 100 } } as Record<string, unknown>, {
      get: (target, key: string) => (key in target ? target[key] : (...args: unknown[]) => calls.push(`${key}(${args.map(String).join(",")})`)),
      set: (target, key: string, value) => ((target[key] = value), true),
    }) as unknown as CanvasRenderingContext2D;
    const conditions = new Map([["a", ["Prone", "Restrained"]]]);
    drawTokens(ctx, [{ token: token("a", { name: "Goblin 2" }), cx: 40, cy: 40 }, { token: token("b", { name: "Goblin 3" }), cx: 140, cy: 40 }], { x: 0, y: 0, w: 200, h: 100 }, 1, { size: 80, scale: 1, activeTokenId: null, font: "Fraunces", brass: "#c9973f", sprite: () => null, conditions });
    const texts = calls.filter((c) => c.startsWith("fillText("));
    // Goblin 2: its initials, its number at the lower right (x > 40), and "2" conditions at the upper left (x < 40).
    const marks = texts.filter((c) => c.startsWith("fillText(2,")).map((c) => Number(c.split(",")[1]));
    expect(marks.some((x) => x > 40) && marks.some((x) => x < 40)).toBe(true);
    // Goblin 3 has none: only its initials and number.
    expect(texts.filter((c) => Number(c.split(",")[1]) >= 100).map((c) => c.split(",")[0])).toEqual(["fillText(G3", "fillText(3"]);
    // The marker is a diamond: a path of straight lines.
    expect(calls.filter((c) => c.startsWith("lineTo(")).length).toBe(3);
  });

  it("uses the first letters of the first two words", () => {
    expect(initials("Wren  Ashdown the Bold")).toBe("WA");
    expect(initials("goblin")).toBe("G");
  });
});
