#!/usr/bin/env node
/**
 * Accessibility audit of every main screen, in both themes, on a phone and on a desktop, against the production build.
 *
 *   pnpm --filter @mimicbox/companion build && node tests/e2e/a11y.mjs
 *
 * A DM hosts a game over a relay on this machine and a player joins with a character, as in table.mjs, so every
 * screen has real content. On each screen, at 390 and 1366 pixels wide (the sheet also at 820 and 1180, a tablet both ways up; the sheet,
 * the builder and the player's map also on a phone on its side, 844 by 390), in the dark and light themes, it checks:
 *
 * - text contrast (WCAG 2.2 AA: 4.5:1, or 3:1 for large text) of every visible piece of text, placeholders and
 *   field values against the first opaque background behind it. The grain texture is ignored (the solid colour under
 *   it is used); gradients such as the lamp glow are blended in at their strongest stop, and the worse result counts;
 * - non-text contrast (WCAG 1.4.11, 3:1): text fields' edges against what's around them, and the current tab's mark;
 * - interactive elements smaller than 44 by 44 CSS pixels (docs/design.md), except links inside running text;
 * - every interactive element can be reached with Tab, shows a visible focus ring (2 pixels, 3:1 against the
 *   background, not clipped by a scrolling container), is not hidden behind something else, and a modal dialog
 *   takes focus and keeps Tab inside it;
 * - with prefers-reduced-motion, no transition or animation runs, and the page does not smooth-scroll;
 * - axe-core's WCAG A and AA rules other than colour contrast (names, labels, roles, landmarks).
 *
 * Map art (tiles, tokens, pins, fog, walls, the grid) is the same on both themes and is left out of the contrast
 * and size checks; the controls and labels laid over the map are checked like everything else. Screenshots of every screen in every theme go to
 * tests/e2e/screenshots/a11y/, with a JSON report. Exits non-zero if anything fails.
 */
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const DIST = resolve("apps/companion/dist");
const SHOTS = resolve("tests/e2e/screenshots/a11y");
const FIXTURES = resolve("tests/e2e/fixtures");
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
rmSync(SHOTS, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });
if (!existsSync(join(DIST, "studio.html"))) {
  console.error("Build the app first: pnpm --filter @mimicbox/companion build");
  process.exit(1);
}

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".webmanifest": "application/manifest+json", ".map": "application/json" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = join(DIST, path === "/" ? "index.html" : path);
  if (!file.startsWith(DIST) || !existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;

const { createWsRelayServer } = await import(pathToFileURL(resolve("packages/table/node_modules/@trystero-p2p/ws-relay/dist/server.mjs")).href);
const relay = createWsRelayServer({ host: "127.0.0.1", port: 0 });
await relay.ready;
const relayUrl = `ws://127.0.0.1:${relay.address().port}`;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--disable-features=WebRtcHideLocalIpsWithMdns"],
});

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1366, height: 900 };
const TABLET = { width: 820, height: 1180 };
const TABLET_LANDSCAPE = { width: 1180, height: 820 };
// A phone on its side: the sheet's one-line bar and tab rail, the builder, and the map with its panel over it.
const PHONE_LANDSCAPE = { width: 844, height: 390 };
const SMALL_PHONE_LANDSCAPE = { width: 667, height: 375 };
const errors = [];
async function device(name, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${name}: ${m.text()}`));
  return page;
}

/**
 * Known exceptions, each with its reason. A finding is waived when its kind matches and its text matches `match`.
 * Keep this short: fix the screen instead where that is possible.
 */
const WAIVERS = [
  { kind: "target", match: /^div\.table-resize "Side panel width": 10x/, reason: "The side panel's resize bar is drawn 10 pixels wide, but its ::before reaches a full 44-pixel strip that takes the drag." },
];

// ---------------------------------------------------------------------------------------------------------------
// In the page: the checks themselves. Installed on window.__a11y; everything here runs in the browser.
// ---------------------------------------------------------------------------------------------------------------
function install() {
  const MAP_ART = ".map-surface";
  const INTERACTIVE =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="slider"], [role="separator"][tabindex], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

  // ----- colour -----
  const probe = document.createElement("canvas").getContext("2d");
  function parse(str) {
    let m = /^rgba?\(([^)]+)\)$/.exec(str);
    if (m) {
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return [p[0], p[1], p[2], p[3] ?? 1];
    }
    m = /^color\(srgb ([^)]+)\)$/.exec(str);
    if (m) {
      const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number);
      return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1];
    }
    if (str === "transparent") return [0, 0, 0, 0];
    probe.fillStyle = "#000";
    probe.fillStyle = str;
    const v = probe.fillStyle;
    if (v.startsWith("#")) return [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16), 1];
    return parse(v);
  }
  const over = (top, under) => {
    const a = top[3] + under[3] * (1 - top[3]);
    if (a === 0) return [0, 0, 0, 0];
    return [0, 1, 2].map((i) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a).concat(a);
  };
  const lum = (c) => {
    const [r, g, b] = c.slice(0, 3).map((v) => {
      v /= 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const hex = (c) => "#" + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  /** Colours a gradient can show: its stops. The grain (an SVG url) is texture over the solid colour, so it adds none. */
  function gradientStops(image) {
    if (!image || image === "none" || !/gradient\(/.test(image)) return [];
    return [...image.matchAll(/(rgba?\([^)]+\)|color\(srgb [^)]+\))/g)].map((m) => parse(m[1]));
  }

  /**
   * The backgrounds behind an element: the first opaque background colour up the tree, with every translucent colour
   * between composited on top. Several candidates when a gradient sits in between (with and without its stops).
   * Returns null when what lies behind is a picture (map art, a handout picture), which this check can't read.
   */
  function backgrounds(el) {
    const layers = [];
    let opacity = 1;
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.opacity !== "1") opacity *= Number(s.opacity);
      const c = parse(s.backgroundColor);
      const stops = gradientStops(s.backgroundImage);
      if (/url\(/.test(s.backgroundImage) && !/data:image\/svg\+xml/.test(s.backgroundImage)) return null;
      if (e !== el && (e.tagName === "IMG" || e.tagName === "VIDEO" || e.tagName === "CANVAS")) return null;
      if (e.matches(MAP_ART) && c[3] < 1) return null;
      layers.push({ c, stops });
      if (c[3] >= 1) break;
    }
    if (!layers.length || layers[layers.length - 1].c[3] < 1) layers.push({ c: parse(getComputedStyle(document.documentElement).backgroundColor), stops: [] });
    // Composite bottom-up; each gradient doubles the candidates (without it, and with each of its stops).
    let candidates = [[255, 255, 255, 1]];
    for (const { c, stops } of layers.reverse()) {
      const next = [];
      for (const under of candidates) {
        const solid = over(c, under);
        next.push(solid);
        for (const stop of stops) next.push(over(stop, solid));
      }
      candidates = next.slice(0, 16);
    }
    return { candidates, opacity };
  }

  const visible = (el) =>
    el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true }) &&
    el.getClientRects().length > 0 &&
    !el.closest("[inert]") &&
    (() => {
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    })();
  const describe = (el) => {
    const label = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.value || "").replace(/\s+/g, " ").trim().slice(0, 50);
    const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
    return `${el.tagName.toLowerCase()}${cls} "${label}"`;
  };
  const disabled = (el) => !!el.closest(":disabled, [aria-disabled='true']");
  /** The modal dialog open now, if any: then only it counts. */
  const modal = () => [...document.querySelectorAll('[role="dialog"][aria-modal="true"], dialog:modal')].filter(visible).pop() ?? null;
  const scope = () => modal() ?? document.body;

  function contrastOf(el, color, sizePx, weight, what) {
    const bgs = backgrounds(el);
    if (!bgs) return null;
    const fg = parse(color);
    const alpha = fg[3] * bgs.opacity;
    const large = sizePx >= 24 || (sizePx >= 18.66 && weight >= 700);
    const need = large ? 3 : 4.5;
    let worst = null;
    for (const bg of bgs.candidates) {
      const shown = over([...fg.slice(0, 3), alpha], bg);
      const r = ratio(shown, bg);
      if (!worst || r < worst.r) worst = { r, fg: shown, bg };
    }
    if (worst.r + 0.005 >= need) return null;
    return `${what}${describe(el)}: ${worst.r.toFixed(2)}:1, needs ${need}:1 (${hex(worst.fg)} on ${hex(worst.bg)}, ${Math.round(sizePx)}px)`;
  }

  /** Text contrast of everything visible in scope, deduplicated by element and message. */
  function contrast() {
    const out = new Set();
    const root = scope();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim()) continue;
      const el = n.parentElement;
      if (!el || seen.has(el)) continue;
      seen.add(el);
      if (el.closest(`svg, script, style, noscript, .visually-hidden, option, ${MAP_ART}`) || disabled(el) || !visible(el)) continue;
      const s = getComputedStyle(el);
      if (s.color === "transparent") continue;
      const f = contrastOf(el, s.color, parseFloat(s.fontSize), Number(s.fontWeight), "");
      if (f) out.add(f);
    }
    for (const el of root.querySelectorAll("input, textarea, select")) {
      if (el.closest(MAP_ART) || disabled(el) || !visible(el) || ["checkbox", "radio", "range", "color", "file"].includes(el.type)) continue;
      const s = getComputedStyle(el);
      if (el.value) {
        const f = contrastOf(el, s.color, parseFloat(s.fontSize), Number(s.fontWeight), "value of ");
        if (f) out.add(f);
      } else if (el.placeholder) {
        const p = getComputedStyle(el, "::placeholder");
        const f = contrastOf(el, p.color, parseFloat(p.fontSize), Number(p.fontWeight), "placeholder of ");
        if (f) out.add(f);
      }
    }
    return [...out];
  }

  /**
   * Non-text contrast (WCAG 1.4.11, 3:1): a text field's edge against what's around it, unless the field's own
   * fill already stands out, and the tab bar's mark under the current tab.
   */
  function edges() {
    const out = new Set();
    const root = scope();
    const worstAgainst = (color, el) => {
      const bgs = backgrounds(el);
      if (!bgs) return null;
      const fg = parse(color);
      let worst = Infinity;
      for (const bg of bgs.candidates) worst = Math.min(worst, ratio(over(fg, bg), bg));
      return worst;
    };
    for (const el of root.querySelectorAll("input, textarea, select")) {
      if (el.closest(MAP_ART) || disabled(el) || !visible(el) || ["checkbox", "radio", "range", "color", "file", "hidden"].includes(el.type)) continue;
      const s = getComputedStyle(el);
      const around = el.parentElement;
      if (!around) continue;
      const edge = parseFloat(s.borderTopWidth) > 0 ? worstAgainst(s.borderTopColor, around) : 0;
      const fill = worstAgainst(s.backgroundColor, around) ?? 0;
      if (edge === null) continue;
      if (Math.max(edge, fill) + 0.005 < 3) out.add(`edge of ${describe(el)}: ${Math.max(edge, fill).toFixed(2)}:1, needs 3:1`);
    }
    for (const el of root.querySelectorAll('.tabbar [aria-current="page"]')) {
      if (!visible(el)) continue;
      const m = /rgba?\([^)]*\)/.exec(getComputedStyle(el).boxShadow);
      if (!m) {
        out.add(`current tab ${describe(el)} has no mark`);
        continue;
      }
      const r = worstAgainst(m[0], el);
      if (r !== null && r + 0.005 < 3) out.add(`current-tab mark ${describe(el)}: ${r.toFixed(2)}:1, needs 3:1`);
    }
    return [...out];
  }

  /** The box you can hit: a check box or file field counts with its label. */
  function hitBox(el) {
    const label = el.closest("label") ?? (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
    if (label && (el.matches("input") || !visible(el))) return label;
    return el;
  }
  /** A link or link-like button inside running text: exempt from the target size (WCAG 2.5.8). */
  function inline(el) {
    if (!getComputedStyle(el).display.startsWith("inline")) return false;
    const block = el.parentElement?.closest("p, li, td, dd, blockquote, .prose") ?? el.parentElement;
    return (block?.textContent.trim().length ?? 0) > el.textContent.trim().length + 2;
  }
  function interactive() {
    return [...scope().querySelectorAll(INTERACTIVE)].filter((el) => !disabled(el) && !el.closest(MAP_ART));
  }
  function targets() {
    const out = new Set();
    for (const el of interactive()) {
      const box = hitBox(el);
      if (!visible(box) || inline(el)) continue;
      const r = box.getBoundingClientRect();
      if (r.width + 0.5 < 44 || r.height + 0.5 < 44) out.add(`${describe(el)}: ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return [...out];
  }

  // ----- keyboard -----
  let mark = 0;
  /** What has focus now, and whether its focus ring can be seen. */
  function focused() {
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return { id: null };
    if (!el.dataset.a11yId) el.dataset.a11yId = String(++mark);
    const problems = [];
    const m = modal();
    if (m && !m.contains(el)) problems.push("focus left the open dialog");
    // A field hidden inside its label shows focus on the label.
    const shown = visible(el) ? el : visible(hitBox(el)) ? hitBox(el) : null;
    if (!shown) problems.push("focus went to something invisible");
    else {
      const el = shown;
      const s = getComputedStyle(el);
      const width = s.outlineStyle === "none" ? 0 : parseFloat(s.outlineWidth);
      if (width < 2 && s.boxShadow === "none") problems.push(`no visible focus ring (outline ${s.outlineStyle} ${s.outlineWidth})`);
      else if (width >= 2) {
        const bgs = backgrounds(el.parentElement ?? el);
        if (bgs) {
          const ring = parse(s.outlineColor);
          const worst = Math.min(...bgs.candidates.map((bg) => ratio(over(ring, bg), bg)));
          if (worst < 3) problems.push(`focus ring contrast ${worst.toFixed(2)}:1, needs 3:1`);
        }
        // A scrolling or clipping container cuts the ring off.
        const reach = Math.max(0, parseFloat(s.outlineOffset) + width);
        const r = el.getBoundingClientRect();
        for (let a = el.parentElement, fixed = getComputedStyle(el).position === "fixed"; a && a !== document.body && !fixed; a = a.parentElement) {
          const as = getComputedStyle(a);
          // Past a fixed element, the containers it sits in no longer clip it.
          fixed = as.position === "fixed";
          if (as.overflowX === "visible" && as.overflowY === "visible") continue;
          const ar = a.getBoundingClientRect();
          const cut = [r.left - reach < ar.left - 0.5 && "left", r.right + reach > ar.right + 0.5 && "right", r.top - reach < ar.top - 0.5 && "top", r.bottom + reach > ar.bottom + 0.5 && "bottom"].filter(Boolean);
          // Only a container whose edge cuts through the ring; one the element is scrolled out of is fine.
          const inside = r.right > ar.left && r.left < ar.right && r.bottom > ar.top && r.top < ar.bottom;
          if (cut.length && inside) {
            problems.push(`focus ring clipped at the ${cut.join(", ")} by ${describe(a).slice(0, 40)}`);
            break;
          }
        }
      }
      // Something on top hides it completely (WCAG 2.4.11). Sample the part of it inside the window.
      const b = el.getBoundingClientRect();
      const r = { left: Math.max(0, b.left), top: Math.max(0, b.top), right: Math.min(innerWidth, b.right), bottom: Math.min(innerHeight, b.bottom) };
      r.width = r.right - r.left;
      r.height = r.bottom - r.top;
      const pts =
        r.width <= 0 || r.height <= 0
          ? []
          : [
              [r.left + r.width / 2, r.top + r.height / 2],
              [r.left + Math.min(3, r.width / 2), r.top + Math.min(3, r.height / 2)],
              [r.right - Math.min(3, r.width / 2), r.bottom - Math.min(3, r.height / 2)],
              [r.left + Math.min(3, r.width / 2), r.bottom - Math.min(3, r.height / 2)],
              [r.right - Math.min(3, r.width / 2), r.top + Math.min(3, r.height / 2)],
            ];
      const hit = pts.some(([x, y]) => {
        const top = document.elementFromPoint(x, y);
        return top && (el.contains(top) || top.contains(el) || hitBox(el).contains(top));
      });
      if (!hit) {
        const top = pts.length ? document.elementFromPoint(pts[0][0], pts[0][1]) : null;
        problems.push(top ? `hidden behind ${describe(top).slice(0, 40)} when focused` : "outside the window when focused");
      }
    }
    return { id: el.dataset.a11yId, what: describe(el), problems };
  }
  function startKeyboard() {
    for (const el of document.querySelectorAll("[data-a11y-id]")) delete el.dataset.a11yId;
    const m = modal();
    const inside = m ? m.contains(document.activeElement) : true;
    // Start from the top of the page, or of the dialog.
    if (!m) document.activeElement?.blur?.();
    scrollTo(0, 0);
    return { modal: !!m, inside };
  }
  function unreached(ids) {
    const reached = new Set(ids);
    const out = [];
    for (const el of [...scope().querySelectorAll(INTERACTIVE + ", input[type=file]")]) {
      if (disabled(el) || reached.has(el.dataset.a11yId)) continue;
      if (!visible(el)) {
        // A file field hidden inside its label button counts as that button.
        const proxy = hitBox(el);
        if (proxy === el || !visible(proxy)) continue;
        if (reached.has(proxy.dataset.a11yId)) continue;
        out.push(`${describe(proxy)} (picks a file)`);
        continue;
      }
      // Radio buttons are one stop per group.
      if (el.type === "radio" && el.name && [...document.querySelectorAll(`input[type=radio][name="${CSS.escape(el.name)}"]`)].some((r) => reached.has(r.dataset.a11yId))) continue;
      // A container that is focusable only to scroll, when what's in it is reached.
      if (el.contains(document.querySelector(`[data-a11y-id]`)) && el.matches("[tabindex]") && !el.matches("button, a, input, select, textarea")) continue;
      out.push(describe(el));
    }
    return out;
  }

  // ----- motion -----
  function motion() {
    const out = new Set();
    const secs = (v) => Math.max(0, ...v.split(",").map((x) => (x.trim().endsWith("ms") ? parseFloat(x) / 1000 : parseFloat(x))));
    for (const el of document.querySelectorAll("*")) {
      for (const pseudo of [null, "::before", "::after"]) {
        const s = getComputedStyle(el, pseudo);
        if (s.transitionProperty !== "none" && secs(s.transitionDuration) + secs(s.transitionDelay) > 0.001) out.add(`transition on ${describe(el)}${pseudo ?? ""}: ${s.transitionDuration}`);
        if (s.animationName !== "none" && secs(s.animationDuration) > 0.001) out.add(`animation ${s.animationName} on ${describe(el)}${pseudo ?? ""}`);
        if (!pseudo && s.scrollBehavior === "smooth") out.add(`smooth scrolling on ${describe(el)}`);
      }
    }
    for (const a of document.getAnimations()) {
      const t = a.effect?.getComputedTiming?.();
      if (a.playState === "running" && t && Number(t.duration) > 1) out.add(`script animation on ${a.effect.target ? describe(a.effect.target) : "?"}`);
    }
    return [...out];
  }

  window.__a11y = { contrast, edges, targets, focused, startKeyboard, unreached, motion, modal: () => !!modal() };
}

// ---------------------------------------------------------------------------------------------------------------
// In Node: walking each screen through the four shapes.
// ---------------------------------------------------------------------------------------------------------------
const findings = [];
const waived = [];
let shotIndex = 0;
const started = Date.now();

async function setTheme(page, theme) {
  await page.evaluate((t) => {
    if (t === "dark") localStorage.removeItem("mimicbox:theme");
    else localStorage.setItem("mimicbox:theme", t);
    // The same event another window's change sends: the app applies it and its theme picker follows.
    window.dispatchEvent(new StorageEvent("storage", { key: "mimicbox:theme" }));
    document.documentElement.dataset.theme = t;
  }, theme);
}

async function ensureInstalled(page) {
  if (!(await page.evaluate(() => !!window.__a11y))) await page.evaluate(install);
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ path: AXE });
}

async function keyboard(page) {
  const start = await page.evaluate(() => window.__a11y.startKeyboard());
  const out = [];
  if (start.modal && !start.inside) out.push("an open dialog doesn't take focus");
  const ids = [];
  const problems = new Map();
  let first = null;
  let blanks = 0;
  for (let i = 0; i < 400; i++) {
    await page.keyboard.press("Tab");
    const f = await page.evaluate(() => window.__a11y.focused());
    if (!f.id) {
      // Past the last element focus leaves the page; the next Tab comes back to the first.
      if (++blanks > 2) break;
      continue;
    }
    if (f.id === first) break;
    first ??= f.id;
    ids.push(f.id);
    for (const p of f.problems) problems.set(`${f.what}: ${p}`, true);
    if (f.problems.includes("focus left the open dialog")) break;
  }
  out.push(...problems.keys());
  for (const u of await page.evaluate((ids) => window.__a11y.unreached(ids), ids)) out.push(`${u}: can't be reached with Tab`);
  return { problems: out, stops: ids.length };
}

async function axe(page) {
  const result = await page.evaluate(async () => {
    const r = await window.axe.run({ exclude: [[".map-surface"]] }, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
      resultTypes: ["violations"],
    });
    return r.violations.map((v) => ({ id: v.id, help: v.help, nodes: v.nodes.slice(0, 6).map((n) => n.target.join(" ")) }));
  });
  return result.map((v) => `${v.id}: ${v.help} (${v.nodes.join("; ")})`);
}

function record(screen, shape, theme, kind, items) {
  for (const detail of items) {
    const w = WAIVERS.find((x) => x.kind === kind && x.match.test(detail));
    const f = { screen, shape, theme, kind, detail };
    (w ? waived : findings).push(w ? { ...f, reason: w.reason } : f);
  }
}

/**
 * Audits what `page` shows now, as `screen`, in each theme at each width (or the widths given). `prepare` runs after
 * every resize, for screens that need a step to come back (such as reopening a dialog the resize closed).
 */
async function audit(page, screen, { shapes = { phone: PHONE, desktop: DESKTOP }, prepare } = {}) {
  const original = page.viewportSize();
  const t0 = Date.now();
  let summary = [];
  for (const [shape, size] of Object.entries(shapes)) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    if (prepare) await prepare();
    for (const theme of ["dark", "light"]) {
      await setTheme(page, theme);
      await page.waitForTimeout(80);
      await ensureInstalled(page);
      // Start each screenshot from the top, without the focus ring the last keyboard pass left behind.
      await page.evaluate(() => {
        if (!window.__a11y.modal()) document.activeElement?.blur?.();
        for (const el of document.querySelectorAll("*")) if (el.scrollTop > 0) el.scrollTop = 0;
        scrollTo(0, 0);
      });
      await page.screenshot({ path: join(SHOTS, `${String(++shotIndex).padStart(3, "0")}-${screen}-${shape}-${theme}.png`) });
      const before = findings.length;
      record(screen, shape, theme, "contrast", await page.evaluate(() => window.__a11y.contrast()));
      record(screen, shape, theme, "edges", await page.evaluate(() => window.__a11y.edges()));
      record(screen, shape, theme, "target", await page.evaluate(() => window.__a11y.targets()));
      // Names, roles and keyboard reachability don't change with the theme: check them once per width.
      if (theme === "dark") record(screen, shape, theme, "axe", await axe(page));
      const kb = await keyboard(page);
      // Reachability doesn't change with the theme either; ring contrast does.
      record(screen, shape, theme, "keyboard", theme === "dark" ? kb.problems : kb.problems.filter((p) => /contrast/.test(p)));
      if (theme === "dark") {
        await page.emulateMedia({ reducedMotion: "reduce" });
        record(screen, shape, theme, "motion", await page.evaluate(() => window.__a11y.motion()));
        await page.emulateMedia({ reducedMotion: null });
      }
      summary.push(`${shape}/${theme} ${findings.length - before}`);
      await page.evaluate(() => scrollTo(0, 0));
    }
  }
  await setTheme(page, "dark");
  if (original) await page.setViewportSize(original);
  await page.waitForTimeout(150);
  if (prepare) await prepare();
  console.log(`  ${screen.padEnd(28)} ${summary.join(", ")} findings (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

async function eventually(fn, message, timeout = 20000) {
  const until = Date.now() + timeout;
  for (;;) {
    if (await fn().catch(() => false)) return;
    if (Date.now() > until) throw new Error(`Timed out: ${message}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** The DM's studio: Play mode, or a Prepare tab. */
/** Play's side panel shows one tab at a time on a wide screen (ADR 0010); a phone shows everything below the map. */
async function playTab(page, name) {
  const tab = page.getByRole("tablist", { name: "Play panel" }).getByRole("tab", { name: new RegExp(`^${name}`) });
  if ((await tab.count()) && (await tab.getAttribute("aria-selected")) !== "true") await tab.click();
}
async function dmTo(page, place, panelTab) {
  const mode = place === "play" ? "Play" : "Prepare";
  const switcher = page.getByRole("group", { name: "Mode" }).getByRole("button", { name: mode });
  if ((await switcher.getAttribute("aria-pressed")) !== "true") await switcher.click();
  if (place === "play") return panelTab && playTab(page, panelTab);
  const names = { world: "World", maps: "Maps", encounters: "Encounters", handouts: "Handouts", scenes: "Scenes", sessions: "Sessions", library: "Library", players: "Players", campaign: "Campaign" };
  const tab = page.getByRole("navigation", { name: "Prepare" }).getByRole("button", { name: names[place], exact: true });
  if ((await tab.getAttribute("aria-pressed")) !== "true") await tab.click();
}

const dm = await device("DM", DESKTOP);
const player = await device("Player", PHONE);
let failed = null;

try {
  console.log("Player, before joining");
  await player.goto(base);
  await player.getByText("Your vault is empty").waitFor();
  await audit(player, "vault-empty");
  await player.getByRole("button", { name: "Build a character", exact: true }).first().click();
  await player.getByRole("button", { name: /^Rogue/ }).click();
  await player.getByText("Sneak Attack").first().waitFor();
  await audit(player, "builder-class", { shapes: { phone: PHONE, "phone-landscape": PHONE_LANDSCAPE, desktop: DESKTOP } });
  // The player's own species: the form, with a name and one trait filled in.
  const openSpeciesForm = async () => {
    if (!(await player.getByRole("heading", { name: "Make your own species" }).isVisible())) {
      if (!(await player.getByRole("button", { name: "Make your own species" }).isVisible())) await player.getByRole("button", { name: /^Next: Species/ }).click();
      await player.getByRole("button", { name: "Make your own species" }).click();
    }
    await player.getByLabel("Species name").fill("Mothfolk");
    await player.getByLabel("Trait name").fill("Dusty wings");
  };
  await openSpeciesForm();
  await audit(player, "builder-own-species", { prepare: openSpeciesForm });
  await player.goto(base);
  const chooser = player.waitForEvent("filechooser");
  await player.getByRole("button", { name: "Import a file" }).click();
  await (await chooser).setFiles(join(FIXTURES, "wren.mimicbox-character"));
  await player.getByText(/^Imported /).waitFor();
  await audit(player, "vault");
  const openDiceSettings = async () => {
    if ((await player.getByRole("dialog").count()) > 0) return;
    await player.getByRole("button", { name: "Dice settings" }).click();
    await player.getByRole("dialog").waitFor();
  };
  await openDiceSettings();
  await audit(player, "dialog-dice-settings", { prepare: openDiceSettings });
  await player.keyboard.press("Escape");

  console.log("DM studio");
  await dm.goto(`${base}studio.html?relay=${encodeURIComponent(relayUrl)}`);
  await dm.getByLabel("Campaign name").waitFor();
  await audit(dm, "studio-campaigns-empty");
  await dm.getByLabel("Campaign name").fill("The Sunken Bell");
  await dm.getByRole("button", { name: "Create campaign" }).click();
  await dm.getByRole("heading", { name: "The Sunken Bell" }).waitFor();
  const inviteInput = dm.getByRole("textbox", { name: "Invite link" });
  await inviteInput.waitFor();
  const invite = await inviteInput.inputValue();

  console.log("Player joins");
  await player.goto(invite);
  await player.getByLabel("Your name at the table").waitFor();
  await audit(player, "join");
  await player.getByLabel("Your name at the table").fill("Alice");
  await player.getByRole("button", { name: "Join the game" }).click();
  await player.getByRole("heading", { name: "Wren Ashdown" }).waitFor();
  await eventually(async () => /At The Sunken Bell/.test(await player.locator(".sheet-top").innerText()), "the sheet connects");

  console.log("DM prepares");
  await dmTo(dm, "players");
  await eventually(async () => /Played by Alice/.test(await dm.locator("main").innerText()), "the DM sees Alice");
  await audit(dm, "prepare-players");

  // World: a place and a person, with secrets.
  await dmTo(dm, "world");
  const world = dm.getByRole("region", { name: "World" });
  const entry = dm.getByRole("form", { name: "World entry" });
  await audit(dm, "prepare-world-empty");
  await world.getByRole("button", { name: "New place" }).click();
  await entry.getByLabel("Place name").fill("Port Ashen");
  await entry.getByLabel("Paragraph 1").fill("A rain-soaked harbour town. Ask for [[Mara the ferrywoman]].");
  await entry.getByRole("checkbox", { name: "Players know about this place" }).check();
  await entry.getByLabel("Picture of Port Ashen").setInputFiles(join(FIXTURES, "docks.png"));
  await entry.getByRole("button", { name: "Picture shown to players" }).waitFor();
  await entry.getByRole("button", { name: "Save place" }).click();
  await world.getByRole("button", { name: "New person" }).click();
  await entry.getByLabel("Person name").fill("Mara the ferrywoman");
  await entry.getByLabel("Inside").selectOption({ label: "Port Ashen" });
  await entry.getByLabel("Paragraph 1").fill("Grey cloak, kind eyes.");
  await entry.getByRole("button", { name: "Add a paragraph" }).click();
  await entry.getByLabel("Paragraph 2").fill("Secretly serves the drowned god.");
  await entry.getByRole("button", { name: "Only you" }).last().click();
  await entry.getByRole("checkbox", { name: "Players know about this person" }).check();
  await audit(dm, "prepare-world-edit");
  await entry.getByRole("button", { name: "Save person" }).click();
  await world.getByRole("article", { name: "Mara the ferrywoman" }).waitFor();
  await audit(dm, "prepare-world-page");

  // Maps: the docks, a grid, a hidden token, pins on both layers, two squares revealed.
  await dmTo(dm, "maps");
  await audit(dm, "prepare-maps-empty");
  const mapChooser = dm.waitForEvent("filechooser");
  await dm.getByRole("button", { name: "Add a map" }).click();
  await (await mapChooser).setFiles(join(FIXTURES, "docks.png"));
  await dm.getByRole("button", { name: /^docks/ }).waitFor({ timeout: 20000 });
  await dm.getByText("Grid", { exact: true }).click();
  await dm.getByLabel("Square size (px)").fill("100");
  await dm.getByRole("button", { name: "Apply grid" }).click();
  await dm.getByLabel("Creature token").fill("Spy");
  await dm.getByRole("checkbox", { name: "Hidden" }).last().check();
  await dm.getByRole("button", { name: "Add token" }).click();
  await dm.getByRole("button", { name: "Reveal all" }).click();
  const dmSurface = dm.getByRole("group", { name: "docks, as you see it" }).locator(".map-surface");
  const at = async (px, py) => {
    const b = await dmSurface.boundingBox();
    return [b.x + (px * b.width) / 1100, b.y + (py * b.width) / 1100];
  };
  await dm.getByRole("button", { name: "Pins", exact: true }).click();
  await dm.getByLabel("Pin text").fill("Trap: poison needle");
  await dm.mouse.click(...(await at(250, 250)));
  await dm.getByRole("button", { name: "Players too" }).click();
  await dm.getByLabel("Pin text").fill("Way out");
  await dm.mouse.click(...(await at(150, 50)));
  await dm.getByRole("button", { name: "Show this map to players" }).click();
  await audit(dm, "prepare-maps");
  // The map maker, with a thing placed and selected so its controls are audited too.
  await dm.getByRole("button", { name: "Make a map" }).click();
  {
    const maker = dm.getByRole("region", { name: "Map maker" });
    await maker.getByRole("button", { name: /^Crate/ }).click();
    const b = await maker.getByRole("img", { name: "Squares to paint" }).boundingBox();
    await dm.mouse.click(b.x + b.width / 4, b.y + b.height / 4);
  }
  await audit(dm, "prepare-map-maker");
  await dm.getByRole("region", { name: "Map maker" }).getByRole("button", { name: "Cancel" }).click();

  // Handouts: one shown, one kept back, the editor open.
  await dmTo(dm, "handouts");
  await audit(dm, "prepare-handouts-empty");
  for (const [title, body] of [
    ["The ferryman's letter", "Meet me at the **Sunken Bell** at midnight."],
    ["Villain's plan", "Flood the lower city."],
  ]) {
    await dm.getByRole("button", { name: "Write a handout" }).click();
    await dm.getByLabel("Title").fill(title);
    await dm.getByLabel("Text").fill(body);
    if (title.startsWith("The")) {
      await dm.getByLabel("Handout picture").setInputFiles(join(FIXTURES, "docks.png"));
      await dm.getByRole("button", { name: "Replace picture" }).waitFor();
      await audit(dm, "prepare-handout-edit");
    }
    await dm.getByRole("button", { name: "Save handout" }).click();
  }
  // A PDF handout: its pages become pictures in the studio.
  await dm.getByRole("button", { name: "Write a handout" }).click();
  await dm.getByLabel("Title").fill("The tide table");
  await dm.getByLabel("Handout picture or PDF").setInputFiles(join(FIXTURES, "letter.pdf"));
  await dm.getByRole("button", { name: "Replace PDF" }).waitFor({ timeout: 30000 });
  await audit(dm, "prepare-handout-edit-pdf");
  await dm.getByRole("button", { name: "Save handout" }).click();
  await dm.getByRole("article", { name: "The ferryman's letter" }).getByRole("button", { name: "Show to the party" }).click();
  await dm.getByRole("article", { name: "The tide table" }).getByRole("button", { name: "Show to the party" }).click();
  await audit(dm, "prepare-handouts");

  // Encounters: two goblins and a hidden boss.
  await dmTo(dm, "encounters");
  await audit(dm, "prepare-encounters-empty");
  await dm.getByRole("button", { name: "New encounter" }).click();
  const encounterForm = dm.getByRole("region", { name: "Encounter" });
  await encounterForm.getByLabel("Encounter name").fill("Docks ambush");
  await encounterForm.getByLabel("Map").selectOption({ label: "docks" });
  await encounterForm.locator("summary", { hasText: "Add from the bestiary" }).click();
  await encounterForm.getByLabel("How many", { exact: true }).fill("2");
  await encounterForm.getByLabel("Search the bestiary").fill("goblin war");
  await encounterForm.getByRole("button", { name: "Add 2 Goblin Warrior" }).click();
  await encounterForm.getByLabel("How many", { exact: true }).fill("1");
  await encounterForm.getByLabel("Search the bestiary").fill("goblin boss");
  await encounterForm.getByRole("button", { name: "Add Goblin Boss" }).click();
  await encounterForm.getByRole("list", { name: "Creatures in this encounter" }).getByRole("listitem").filter({ hasText: "Goblin Boss" }).getByRole("button", { name: "Seen" }).click();
  await audit(dm, "prepare-encounter-edit");
  await encounterForm.getByRole("button", { name: "Save encounter" }).click();
  await audit(dm, "prepare-encounters");

  // Scenes: one planned scene with its map, fight and handout.
  await dmTo(dm, "scenes");
  await audit(dm, "prepare-scenes-empty");
  await dm.getByRole("button", { name: "New scene" }).click();
  const sceneForm = dm.getByRole("region", { name: "Scene", exact: true });
  await sceneForm.getByLabel("Scene title").fill("Trouble on the pier");
  await sceneForm.getByLabel("Notes for you").fill("They strike when the bell rings.");
  await sceneForm.getByLabel("Map").selectOption({ label: "docks" });
  await sceneForm.getByLabel("Fight").selectOption({ label: "Docks ambush" });
  await sceneForm.getByRole("group", { name: "Handouts to give" }).getByLabel("The ferryman's letter").check();
  await audit(dm, "prepare-scene-edit");
  // An event being planned, a secret with its check.
  await dm.getByRole("button", { name: "Add an event" }).click();
  await dm.getByRole("checkbox", { name: "A secret: it happens only if the party finds it" }).check();
  await audit(dm, "prepare-scene-event");
  await dm.getByRole("group", { name: "New event" }).getByRole("button", { name: "Cancel" }).click();
  await sceneForm.getByRole("button", { name: "Save scene" }).click();
  await audit(dm, "prepare-scenes");

  await dmTo(dm, "campaign");
  await audit(dm, "prepare-campaign");
  // Copy to another campaign: a second campaign to copy into, and an adventure ticked with what it uses.
  const second = await dm.context().newPage();
  await second.goto(`${base}studio.html?relay=${encodeURIComponent(relayUrl)}`);
  await second.getByLabel("Campaign name").fill("The Salt Road");
  await second.getByRole("button", { name: "Create campaign" }).click();
  await second.getByRole("heading", { name: "The Salt Road" }).waitFor();
  await second.close();
  await dmTo(dm, "world");
  await dmTo(dm, "campaign");
  await dm.getByRole("region", { name: "Copy to another campaign" }).getByRole("group", { name: "Encounters" }).getByLabel("Docks ambush").check();
  await audit(dm, "prepare-campaign-copy");
  // Prepare → Library: empty at first; then the encounter and its map saved there, and ticked to add back.
  await dmTo(dm, "library");
  await dm.getByRole("region", { name: "Save to your library" }).waitFor();
  await audit(dm, "prepare-library-empty");
  {
    const saveBox = dm.getByRole("region", { name: "Save to your library" });
    await saveBox.getByRole("group", { name: "Encounters" }).getByLabel("Docks ambush").check();
    await saveBox.getByRole("button", { name: "Save to your library" }).click();
    await saveBox.getByRole("status").waitFor();
    const addBox = dm.getByRole("region", { name: "Add from your library" });
    await addBox.getByRole("group", { name: "Encounters" }).getByLabel("Docks ambush").check();
  }
  await audit(dm, "prepare-library");

  console.log("Play");
  await dmTo(dm, "play", "Session");
  await dm.getByRole("button", { name: "Start session 1" }).click();
  await dm.getByRole("button", { name: "End session" }).waitFor();
  await playTab(dm, "Chat");
  await dm.getByLabel("For", { exact: true }).fill("Ambush");
  await dm.getByRole("button", { name: "Roll in secret" }).click();
  await dm.getByLabel("For", { exact: true }).fill("Ogre club");
  await dm.getByLabel("Dice").fill("2d8+4");
  await dm.getByRole("button", { name: "Roll for the table" }).click();
  await playTab(dm, "Fight");
  await dm.getByRole("button", { name: "Run Docks ambush" }).click();
  await eventually(async () => /Goblin Boss/.test(await dm.getByRole("list", { name: "Initiative order" }).innerText()), "the encounter starts");
  await dm.getByLabel("Creature", { exact: true }).fill("Ogre");
  await dm.getByLabel("Init bonus").fill("-1");
  await dm.getByLabel("HP", { exact: true }).fill("59");
  await dm.getByRole("button", { name: "Add and roll" }).click();
  await dm.getByRole("button", { name: "First turn" }).click();
  // The Ogre is prone for 2 rounds, its conditions left open, so the controls are audited and players and the
  // display show a condition in their turn order.
  {
    const ogre = dm.getByRole("list", { name: "Initiative order" }).getByRole("listitem").filter({ has: dm.getByLabel("Ogre initiative", { exact: true }) });
    await ogre.locator("summary", { hasText: "Conditions" }).click();
    await ogre.getByLabel("Rounds a new condition lasts on Ogre, empty until removed").fill("2");
    await ogre.getByRole("group", { name: "Add a condition to Ogre" }).getByRole("button", { name: "Prone" }).click();
    await eventually(async () => /Prone, 2 rounds left/.test(await ogre.locator("summary").innerText()), "the Ogre is prone");
  }
  // Ambient sound, playing and sent to the remote player, so its controls are audited on both sides.
  {
    const wav = join(mkdtempSync(join(tmpdir(), "mimicbox-sound-")), "rain.wav");
    const rate = 8000, n = rate, buf = Buffer.alloc(44 + n * 2);
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round((Math.random() - 0.5) * 2000), 44 + i * 2);
    writeFileSync(wav, buf);
    await playTab(dm, "Sound");
    const soundBox = dm.getByRole("region", { name: "Sound", exact: true });
    await soundBox.getByLabel("Sound files").setInputFiles(wav);
    await soundBox.getByRole("button", { name: "Play rain" }).click();
    await soundBox.getByRole("checkbox", { name: "Play for remote players too" }).check();
  }
  await playTab(dm, "Fight");
  await audit(dm, "play");
  // On a wide screen Play's side panel shows one tab at a time: each is audited in turn.
  for (const tab of ["Session", "Party", "Map", "Sound", "Chat"]) await audit(dm, `play-${tab.toLowerCase()}`, { shapes: { desktop: DESKTOP }, prepare: () => playTab(dm, tab) });
  // The Draw tool's colours, widths and buttons, above the map.
  await audit(dm, "play-draw", { shapes: { desktop: DESKTOP }, prepare: () => dm.getByRole("button", { name: "Draw", exact: true }).click() });
  await audit(dm, "play-keys", {
    shapes: { desktop: DESKTOP },
    prepare: async () => {
      if (!(await dm.getByRole("dialog", { name: "Keys and commands" }).count())) await dm.getByRole("button", { name: "Keys" }).click();
    },
  });
  await dm.keyboard.press("Escape");
  await dm.getByRole("button", { name: "Move tokens" }).click();
  await playTab(dm, "Sound");
  // The play screen's first view stops above the Sound section: a picture of it at each width and theme.
  for (const [shape, size] of Object.entries({ phone: PHONE, desktop: DESKTOP })) {
    await dm.setViewportSize(size);
    await dm.waitForTimeout(300);
    for (const theme of ["dark", "light"]) {
      await setTheme(dm, theme);
      await dm.waitForTimeout(150);
      await dm.getByRole("region", { name: "Sound", exact: true }).screenshot({ path: join(SHOTS, `${String(++shotIndex).padStart(3, "0")}-play-sound-${shape}-${theme}.png`) });
    }
  }
  await setTheme(dm, "dark");
  await dm.setViewportSize(DESKTOP);
  await playTab(dm, "Fight");
  await dm.getByRole("button", { name: "Stat block for Goblin Boss" }).first().click();
  await dm.getByRole("article", { name: "Goblin Boss stat block" }).waitFor();
  await audit(dm, "play-stat-block", {
    prepare: async () => {
      if ((await dm.getByRole("article", { name: "Goblin Boss stat block" }).count()) === 0) await dm.getByRole("button", { name: "Stat block for Goblin Boss" }).first().click();
    },
  });
  await dm.keyboard.press("Escape");
  // A co-DM (ADR 0009): the DM's invite under Players, the co-DM's join screen and their Play view.
  console.log("Co-DM");
  {
    await dmTo(dm, "players");
    const coDmBox = dm.getByRole("region", { name: "Co-DM" });
    await coDmBox.getByRole("button", { name: "Invite a co-DM" }).click();
    await coDmBox.getByLabel("Your name, as co-DMs see it").fill("Morgan");
    await coDmBox.getByLabel("Your name, as co-DMs see it").press("Enter");
    const coDmField = coDmBox.getByRole("textbox", { name: "Co-DM link" });
    await coDmField.waitFor();
    const coDm = await device("Co-DM", DESKTOP);
    await coDm.goto(await coDmField.inputValue());
    await coDm.getByLabel("Your name").waitFor();
    await audit(coDm, "co-dm-join");
    await coDm.getByLabel("Your name").fill("Sam");
    await coDm.getByRole("button", { name: "Join as co-DM" }).click();
    await eventually(async () => /Goblin Boss/.test(await coDm.getByRole("list", { name: "Initiative order" }).innerText()), "the co-DM sees the fight");
    await eventually(async () => coDm.locator(".map-surface > img").evaluateAll((imgs) => imgs.length > 0 && imgs.every((i) => i.naturalWidth > 0)), "and the map");
    await audit(coDm, "co-dm-play");
    await eventually(async () => /Sam\s*Here/.test(await coDmBox.innerText()), "the DM sees the co-DM");
    await audit(dm, "prepare-players-co-dm");
    // Joining on the DM's network: the DM's co-DM code, the co-DM's place to read it, and their reply.
    await coDmBox.getByRole("button", { name: "Add a co-DM without internet" }).click();
    const lanCode = await coDmBox.getByRole("textbox", { name: "Code for the co-DM" }).inputValue();
    await audit(dm, "prepare-players-co-dm-lan-code");
    const coDmLan = await device("Co-DM on the DM's network", DESKTOP);
    await coDmLan.goto(`${base}studio.html#/`);
    await coDmLan.getByRole("button", { name: "Help run a game on the DM's network" }).click();
    await coDmLan.getByLabel("Co-DM code from the DM").waitFor();
    await audit(coDmLan, "studio-co-dm-network");
    await coDmLan.getByLabel("Co-DM code from the DM").fill(lanCode);
    await coDmLan.getByRole("button", { name: "Read the code" }).click();
    await coDmLan.getByLabel("Your name").fill("Ricky");
    await coDmLan.getByRole("button", { name: "Join as co-DM" }).click();
    await coDmLan.getByRole("textbox", { name: "Your reply" }).waitFor();
    await audit(coDmLan, "co-dm-lan-reply");
    await coDmLan.context().close();
    await coDmBox.getByRole("button", { name: "End co-DM access" }).click();
    await coDmBox.getByRole("button", { name: "End co-DM access now" }).click();
    await coDm.getByRole("heading", { name: /no longer co-DM/ }).waitFor();
    await coDm.context().close();
    await dmTo(dm, "play", "Session");
  }
  // Copying a picture for the table and a sound: the picker shows each kind once the campaign has them.
  await dm.getByRole("region", { name: "Table display" }).getByLabel("Picture for the table display").setInputFiles(join(FIXTURES, "docks.png"));
  await dm.getByRole("region", { name: "Table display" }).getByRole("button", { name: "Show docks on the display" }).waitFor();
  await dmTo(dm, "campaign");
  {
    const copyBox = dm.getByRole("region", { name: "Copy to another campaign" });
    await copyBox.getByRole("group", { name: "Pictures for the table" }).getByLabel("docks").check();
    await copyBox.getByRole("group", { name: "Sounds" }).getByLabel("rain").check();
    await eventually(async () => copyBox.getByRole("group", { name: "Pictures for the table" }).locator("img").evaluateAll((imgs) => imgs.length === 1 && imgs[0].naturalWidth > 0), "the picture shows in the picker");
  }
  await audit(dm, "prepare-campaign-copy-art-sound");
  // The picker runs below the first view: a picture of its last kinds at each width and theme.
  for (const [shape, size] of Object.entries({ phone: PHONE, desktop: DESKTOP })) {
    await dm.setViewportSize(size);
    await dm.waitForTimeout(300);
    for (const theme of ["dark", "light"]) {
      await setTheme(dm, theme);
      await dm.waitForTimeout(150);
      const picks = dm.getByRole("region", { name: "Copy to another campaign" }).locator(".scene-picks").last().locator("..");
      await picks.screenshot({ path: join(SHOTS, `${String(++shotIndex).padStart(3, "0")}-prepare-campaign-copy-picker-${shape}-${theme}.png`) });
    }
  }
  await setTheme(dm, "dark");
  await dm.setViewportSize(DESKTOP);
  await dmTo(dm, "sessions");
  await audit(dm, "prepare-sessions");
  await dmTo(dm, "play", "Fight");

  console.log("Player at the table");
  await eventually(async () => (await player.locator(".combat-banner").count()) > 0, "the fight reaches the player");
  // The sheet in every shape: tabs on a phone; every section side by side on a tablet either way up and a desktop.
  await audit(player, "sheet-actions", { shapes: { phone: PHONE, "phone-landscape": PHONE_LANDSCAPE, "small-landscape": SMALL_PHONE_LANDSCAPE, tablet: TABLET, "tablet-landscape": TABLET_LANDSCAPE, desktop: DESKTOP } });
  for (const tab of ["Skills", "Spells", "Gear", "Notes"]) {
    await player.getByRole("navigation", { name: "Sheet sections" }).getByRole("button", { name: tab }).click();
    await audit(player, `sheet-${tab.toLowerCase()}`, {
      shapes: { phone: PHONE, "phone-landscape": PHONE_LANDSCAPE, desktop: DESKTOP },
      prepare: async () => {
        // Wide, the sheet shows every section at once; narrow, choose the tab again.
        const nav = player.getByRole("navigation", { name: "Sheet sections" });
        if ((await nav.count()) && (await nav.getByRole("button", { name: tab }).count())) await nav.getByRole("button", { name: tab }).click();
      },
    });
  }
  await player.getByRole("navigation", { name: "Sheet sections" }).getByRole("button", { name: "Skills" }).click();
  const openRoll = async () => {
    if ((await player.getByRole("dialog").count()) > 0) return;
    const nav = player.getByRole("navigation", { name: "Sheet sections" });
    if ((await nav.count()) && (await nav.getByRole("button", { name: "Skills" }).count())) await nav.getByRole("button", { name: "Skills" }).click();
    await player.locator(".roll-row", { hasText: /^Athletics/ }).first().click();
    await player.locator(".roll-result .total").waitFor();
  };
  await openRoll();
  await audit(player, "dialog-roll", { prepare: openRoll });
  await player.keyboard.press("Escape");
  const openHp = async () => {
    if ((await player.getByRole("dialog").count()) > 0) return;
    await player.locator(".hp-vital").click();
    await player.getByLabel("Amount").waitFor();
  };
  await openHp();
  await audit(player, "dialog-hit-points", { prepare: openHp });
  await player.keyboard.press("Escape");
  const openTableDrawer = async () => {
    if ((await player.getByRole("dialog").count()) > 0) return;
    await player.locator(".chip-table").click();
    await player.getByRole("dialog").waitFor();
  };
  await openTableDrawer();
  await audit(player, "drawer-table", { prepare: openTableDrawer });
  const openHandout = async () => {
    await openTableDrawer();
    // Only this handout's picture: the PDF handout's pages are in the drawer too, folded away.
    if (!(await player.getByRole("dialog").locator('img.handout-image[alt="The ferryman\'s letter"]').isVisible())) await player.getByRole("dialog").getByText("The ferryman's letter").click();
  };
  await openHandout();
  await audit(player, "drawer-handout", { prepare: openHandout });
  await player.keyboard.press("Escape");
  const openPdfHandout = async () => {
    await openTableDrawer();
    const pages = player.getByRole("list", { name: "The tide table, 3 pages" });
    if (!(await pages.isVisible())) await player.getByRole("dialog").getByText("The tide table").click();
    await eventually(async () => pages.locator("img.handout-image").evaluateAll((imgs) => imgs.length === 3 && imgs.every((i) => i.complete && i.naturalWidth > 0)), "the player gets the PDF handout's three pages");
  };
  await openPdfHandout();
  await audit(player, "drawer-handout-pdf", { prepare: openPdfHandout });
  await player.keyboard.press("Escape");
  const openJournal = async () => {
    if ((await player.getByRole("dialog").count()) > 0) return;
    await player.getByRole("button", { name: "Journal" }).click();
    await player.getByRole("dialog").getByText("Mara the ferrywoman").click();
    await player.getByRole("dialog").getByRole("heading", { name: "Mara the ferrywoman" }).waitFor();
  };
  await eventually(async () => (await player.getByRole("button", { name: "Journal" }).count()) > 0, "the player gets a journal");
  await openJournal();
  await audit(player, "drawer-journal", { prepare: openJournal });
  await player.keyboard.press("Escape");
  const openMap = async () => {
    if ((await player.locator(".table-view").count()) === 0) await player.getByRole("button", { name: "Map", exact: true }).click();
    await player.locator(".table-view").waitFor();
  };
  await openMap();
  await eventually(async () => (await player.locator(".map-surface .pin").count()) === 1, "the player sees the players' pin");
  await eventually(async () => (await player.getByRole("button", { name: "Tap to hear the DM's sound" }).count()) === 1, "the player is offered the DM's sound");
  await audit(player, "player-map", { prepare: openMap });
  await audit(player, "player-map-landscape", { shapes: { landscape: PHONE_LANDSCAPE, "small-landscape": SMALL_PHONE_LANDSCAPE }, prepare: openMap });
  // On its side the panel slides in over the map; it starts folded away.
  const openMapPanel = async () => {
    await openMap();
    if (player.viewportSize().height >= 520) return;
    const toggle = player.getByRole("button", { name: "Show the side panel" });
    if (await toggle.count()) await toggle.click();
    await player.locator(".table-slide").waitFor();
  };
  await audit(player, "player-map-landscape-panel", { shapes: { landscape: PHONE_LANDSCAPE, "small-landscape": SMALL_PHONE_LANDSCAPE }, prepare: openMapPanel });
  await player.setViewportSize(PHONE_LANDSCAPE);
  await player.getByRole("button", { name: "Hide the side panel" }).click();
  await player.setViewportSize(PHONE);
  await player.getByRole("button", { name: "Tap to hear the DM's sound" }).click();
  await eventually(async () => (await player.getByLabel("Volume of the DM's sound").count()) === 1, "and hears it after a tap");
  await audit(player, "player-map-sound", { prepare: openMap });
  await player.getByRole("button", { name: "Mute the DM's sound" }).click();
  // Area templates: the player places a cone; its controls, the list and its label on the map (and, later, on the
  // table display) are checked.
  const openTemplates = async () => {
    await openMap();
    const chip = player.getByRole("button", { name: "Templates", exact: true });
    if ((await chip.getAttribute("aria-pressed")) !== "true") await chip.click();
    await player.getByLabel("Shape").waitFor();
  };
  await openTemplates();
  await player.getByLabel("Shape").selectOption("cone");
  const surface = await player.locator(".table-map .map-surface").boundingBox();
  await player.mouse.move(surface.x + surface.width * 0.27, surface.y + surface.height * 0.45);
  await player.mouse.down();
  await player.mouse.move(surface.x + surface.width * 0.6, surface.y + surface.height * 0.45, { steps: 6 });
  await player.mouse.up();
  await eventually(async () => (await player.locator(".map-surface .template").count()) === 1, "the player places a cone");
  await audit(player, "player-map-templates", { prepare: openTemplates });
  await player.getByRole("button", { name: "Move my token" }).click();

  // The player's turn: the banner turns pink.
  const openSheetTab = async () => {
    if ((await player.locator(".table-view").count()) > 0) await player.getByRole("navigation", { name: "Sheet sections" }).getByRole("button", { name: "Actions" }).click();
    await player.locator(".table-view").waitFor({ state: "detached" });
  };
  await player.setViewportSize(PHONE);
  await openSheetTab();
  await player.getByRole("button", { name: "Roll initiative" }).first().click();
  await player.locator(".roll-result .total").waitFor();
  await player.keyboard.press("Escape");
  await eventually(async () => (await dm.getByLabel("Wren Ashdown initiative").inputValue()) !== "", "the player's initiative reaches the DM");
  for (let i = 0; i < 8 && !/Your turn/.test(await player.locator(".combat-banner").innerText()); i++) {
    await dm.getByRole("button", { name: "Next turn" }).click();
    await player.waitForTimeout(600);
  }
  await eventually(async () => /Your turn/.test(await player.locator(".combat-banner").innerText()), "the player's turn comes round");
  await audit(player, "sheet-your-turn");
  const openDice = async () => {
    if ((await player.getByRole("dialog").count()) > 0) return;
    await player.getByRole("button", { name: "Roll dice" }).click();
    await player.getByRole("dialog").waitFor();
  };
  await openDice();
  await audit(player, "dialog-dice", { prepare: openDice });
  // Rolls go to the DM only: the choice, its note, a roll's result saying where it went, and the history marking each.
  await player.getByRole("group", { name: "Rolls go to" }).getByRole("button", { name: "The DM" }).click();
  await audit(player, "dialog-dice-to-dm", { prepare: openDice });
  await player.keyboard.press("Escape");
  await openRoll();
  await audit(player, "dialog-roll-to-dm", { prepare: openRoll });
  const openHistory = async () => {
    if ((await player.getByRole("list", { name: "Your rolls" }).count()) > 0) return;
    await openRoll();
    await player.getByRole("dialog").getByRole("button", { name: "History" }).click();
    await player.getByRole("list", { name: "Your rolls" }).waitFor();
  };
  await openHistory();
  await audit(player, "drawer-roll-history", { prepare: openHistory });
  await player.getByRole("group", { name: "Rolls go to" }).getByRole("button", { name: "Everyone" }).click();
  await player.keyboard.press("Escape");

  console.log("Table display");
  const [display] = await Promise.all([dm.waitForEvent("popup"), dm.getByRole("button", { name: "Open table display" }).click()]);
  display.on("pageerror", (e) => errors.push(`Display: ${e.message}`));
  await display.setViewportSize({ width: 1280, height: 720 });
  await eventually(async () => (await display.locator(".display-map .map-surface > img").count()) > 0, "the display shows the map");
  await audit(display, "display-map-turns", { shapes: { tv: { width: 1280, height: 720 } } });
  await display.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Party and rolls" }).click();
  await audit(display, "display-party-rolls", { shapes: { tv: { width: 1280, height: 720 } } });
  await display.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Map and turns" }).click();

  // The studio's campaign list, with a campaign in it.
  await dm.goto(`${base}studio.html?relay=${encodeURIComponent(relayUrl)}#/`);
  await dm.getByRole("heading", { name: "Your campaigns" }).waitFor();
  await audit(dm, "studio-campaigns");

  // The DM's library: writing a creature (with what to fix shown), then the library with it and what was saved.
  await dm.getByRole("link", { name: "Your library" }).click();
  await dm.getByRole("heading", { name: "Your library", level: 1 }).waitFor();
  await dm.getByRole("region", { name: "In your library" }).getByRole("group", { name: "Maps" }).waitFor();
  await dm.getByRole("button", { name: "New creature" }).click();
  {
    const form = dm.getByRole("form", { name: "New creature" });
    await form.getByLabel("Hit points (dice)").fill("8d8+16");
    await form.getByRole("button", { name: "Constitution" }).click();
    await form.getByRole("button", { name: "Add a trait or action" }).click();
    const action = form.getByRole("group", { name: "Trait or action 1" });
    await action.getByLabel("Kind").selectOption("Actions");
    await action.getByLabel("Attack bonus").fill("5");
    await action.getByLabel("Damage dice").fill("2d6+3");
    await action.getByLabel("Description").fill("Slashing damage, reach 5 ft.");
    await action.getByLabel("Name").fill("Claws");
    await form.getByRole("button", { name: "Save creature" }).click();
    await form.getByRole("alert").waitFor();
    await form.getByLabel("Name", { exact: true }).first().fill("Bog hag");
    await dm.getByRole("article", { name: "Bog hag stat block" }).waitFor();
  }
  await audit(dm, "library-creature-edit");
  await dm.getByRole("form", { name: "New creature" }).getByRole("button", { name: "Save creature" }).click();
  await dm.getByRole("region", { name: "Your creatures" }).getByRole("button", { name: "Edit Bog hag" }).waitFor();
  await dm.getByRole("region", { name: "In your library" }).getByRole("group", { name: "Encounters" }).getByLabel("Docks ambush").check();
  await audit(dm, "library");

  // The demo campaign, made from the campaign list: its note on where to start, and its adventure's plan.
  console.log("Demo campaign");
  await dm.goto(`${base}studio.html?relay=${encodeURIComponent(relayUrl)}#/`);
  await dm.getByRole("heading", { name: "Your campaigns" }).waitFor();
  await dm.getByRole("button", { name: "Try the demo campaign" }).click();
  await dm.getByRole("heading", { name: "The Dark Lamp (demo)" }).waitFor({ timeout: 30000 });
  await audit(dm, "demo-campaign");
  await dmTo(dm, "scenes");
  await audit(dm, "demo-scenes");
} catch (e) {
  failed = e;
}

const byKind = {};
for (const f of findings) byKind[f.kind] = (byKind[f.kind] ?? 0) + 1;
writeFileSync(join(SHOTS, "report.json"), JSON.stringify({ findings, waived, errors }, null, 2));
if (findings.length) {
  console.log(`\n${findings.length} findings (${Object.entries(byKind).map(([k, n]) => `${k} ${n}`).join(", ")}):`);
  // The same finding usually repeats across widths: list it once, with where it was seen.
  const grouped = new Map();
  for (const f of findings) {
    const key = `${f.kind}: ${f.detail}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(`${f.screen} ${f.shape}/${f.theme}`);
  }
  for (const [k, where] of grouped) console.log(`  FAIL ${k}\n         on ${where.slice(0, 4).join(", ")}${where.length > 4 ? ` and ${where.length - 4} more` : ""}`);
}
if (waived.length) console.log(`${waived.length} waived findings (see WAIVERS).`);
if (errors.length) console.log(`Page errors:\n  ${errors.join("\n  ")}`);
console.log(`Screenshots and report.json in ${SHOTS} (${((Date.now() - started) / 1000).toFixed(0)}s)`);
await browser.close();
server.close();
relay.close?.();
if (failed) {
  console.error(failed);
  process.exit(1);
}
if (findings.length) process.exit(1);
console.log("Accessibility audit passed.");
process.exit(0);
