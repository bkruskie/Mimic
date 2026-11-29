#!/usr/bin/env node
/**
 * The Phase 5 map benchmark: 200 tokens on big maps, on a phone and on a laptop.
 *
 *   pnpm bench                       # builds the app, then runs everything below
 *   node tests/e2e/benchmark.mjs     # against an existing build
 *     --host-only                    # only the host-side vision timings (no browser)
 *     --cpu=4                        # CPU slowdown for the phone (default 4)
 *     --repeat=3                     # repeats of each browser measurement; the median is reported
 *     --scenes=square-lit,square-dark,hex-dark
 *     --trace                        # save a Chrome trace of the first zoom on each device, to see where time goes
 *     --css="..."                    # add CSS to both pages while measuring, to try what a change would save
 *     --conditions                   # a fight in which every third creature has conditions, so tokens carry markers
 *
 * Three scenes, each a 4000 by 4000 pixel map in 64 tiles with 360 to 430 wall cells, 25 to 30 doors and 200
 * tokens (195 creatures, some carrying torches, and 5 party tokens): squares in daylight (players see every token not hidden),
 * squares on a dark map with 20 lights, and hexes on a dark map with 24.
 *
 * The phone is a 390 by 844 window with the CPU slowed down through the DevTools protocol, which only approximates a
 * mid-range phone: it slows JavaScript, style, layout and painting on the page's main thread, not the GPU or the
 * compositor. The laptop is a 1366 by 900 window at full speed. Frame rates come from requestAnimationFrame while
 * the map pans and while a token is dragged (a pointer move every 16 ms); zooming is by the zoom buttons, so each
 * step's frame time is measured instead. Moves are timed from the pointer coming up to the change being painted.
 *
 * The host side (what the DM's computer works out when a token moves) is timed in Node on the same scenes, by
 * loading packages/table through Vite.
 */
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")).map(([k, v]) => [k, v ?? true]));
const HOST_ONLY = args["host-only"] === true;
const CPU = Number(args.cpu ?? 4);
const REPEAT = Number(args.repeat ?? 3);
const SCENES = String(args.scenes ?? "square-lit,square-dark,hex-dark").split(",");
/** Records a Chrome trace of the first zoom and drag on each device, for finding where the time goes. */
const TRACE = args.trace === true;
/** Extra CSS for both pages while measuring, to find what costs the time (for example --css=".token{box-shadow:none}"). */
const CSS = typeof args.css === "string" ? args.css : null;
/** A fight in which every third creature has one or two conditions, linked to its token, so the maps draw markers. */
const CONDITIONS = args.conditions === true;

const DIST = resolve("apps/companion/dist");
const OUT = resolve("tests/e2e/screenshots/benchmark");
const FIXTURES = resolve("tests/e2e/fixtures");
mkdirSync(OUT, { recursive: true });

// ---------- the scenes ----------

const { createServer: createVite } = await import("vite");
const vite = await createVite({ root: process.cwd(), configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, appType: "custom", logLevel: "error" });
const table = await vite.ssrLoadModule("/packages/table/src/index.ts");

/** A small deterministic random number generator, so every run builds the same maps. */
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SIZE = 4000;
const CELL = 80;
const PARTY = 5;
const TOKENS = 200;

function buildMap(name) {
  const kind = name.startsWith("hex") ? "hex-rows" : "square";
  const dark = name.endsWith("dark");
  const grid = { size: CELL, offsetX: 0, offsetY: 0, kind };
  const shape = { width: SIZE, height: SIZE, grid };
  const cols = table.columns(shape);
  const rws = table.rows(shape);
  const rand = random(name.length * 7919);
  // Rooms: a wall across every tenth row and down every twelfth column, with gaps and doors in them.
  const walls = new Set();
  const doors = [];
  for (let y = 5; y < rws - 2; y += 10) {
    for (let x = 0; x < cols; x++) {
      if (x % 10 === 2) continue;
      if (x % 10 === 7) doors.push({ index: y * cols + x, open: doors.length % 3 === 0 });
      else walls.add(y * cols + x);
    }
  }
  for (let x = 8; x < cols - 2; x += 12) {
    for (let y = 0; y < rws; y++) {
      if (y % 10 === 0 || y % 10 === 5) continue;
      walls.add(y * cols + x);
    }
  }
  const free = (x, y) => !walls.has(y * cols + x) && !doors.some((d) => d.index === y * cols + x);
  const spot = () => {
    for (;;) {
      const x = Math.floor(rand() * cols);
      const y = Math.floor(rand() * rws);
      if (free(x, y) && !(Math.abs(x - 25) < 4 && Math.abs(y - 25) < 4)) return { x, y };
    }
  };
  const tokens = [];
  // Four other party tokens, spread over the map, with darkvision; the benchmark's player joins as the fifth.
  for (let i = 0; i < PARTY - 1; i++) {
    tokens.push({ id: `party-${i}`, name: `Hero ${i + 1}`, ...spot(), memberId: `bench-party-${i}`, hidden: false, color: "#7FA66B", ...(dark ? { darkvision: 12 } : {}) });
  }
  for (let i = tokens.length; i < TOKENS - 1; i++) {
    tokens.push({ id: `creature-${i}`, name: `Goblin ${i}`, ...spot(), memberId: null, hidden: i % 25 === 0, color: "#D9476B", ...(dark && i % 20 === 0 ? { light: 4 } : {}) });
  }
  const lights = [];
  if (dark) for (let y = 4; y < rws; y += 10) for (let x = 4; x < cols; x += 10) if (free(x, y)) lights.push({ id: `light-${x}-${y}`, x, y, radius: 6 });
  return {
    id: `bench-${name}`,
    name,
    width: SIZE,
    height: SIZE,
    grid,
    revealed: Array.from({ length: cols * rws }, (_, i) => i),
    tokens,
    walls: [...walls].sort((a, b) => a - b),
    doors,
    explore: { on: true, radius: 0 },
    pins: [],
    ...(dark ? { dark: true, lights } : {}),
  };
}

const maps = SCENES.map(buildMap);

// ---------- host-side timings ----------

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};
const percentile = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN;
};

function hostTimings(m) {
  // The player's token is the fifth party token, at the middle of the map, carrying a lantern on dark maps.
  const player = { id: "player", name: "Wren", x: 25, y: 25, memberId: "bench-player", hidden: false, color: "#C9973F", ...(m.dark ? { light: 12 } : {}) };
  let campaign = { id: "c", name: "Bench", room: "r", key: "k", members: {}, rolls: [], maps: [{ ...m, tokens: [...m.tokens, player] }], activeMapId: m.id, seen: {}, createdAt: "", updatedAt: "" };
  const viewers = ["bench-player", "bench-party-0", "bench-party-1", "bench-party-2", null];
  // A walk over squares never visited before, so no step can be answered from an earlier one; the first round
  // warms up the JavaScript engine and isn't counted.
  const rounds = [[21, 22], [23, 24], [26, 27], [28, 29]];
  const steps = { partyVision: [], publicMap: [], explore: [], move: [] };
  const now = () => performance.now();
  rounds.forEach((ys, round) => {
    for (let i = 0; i < 12; i++) {
      for (const y of ys) {
        const p = { x: 19 + i, y };
        const t0 = now();
        const next = table.movePlayerToken(campaign, "bench-player", "player", p.x, p.y);
        const t1 = now();
        if (!next) throw new Error("The benchmark's move was refused");
        const map = table.activeMap(next);
        for (const v of viewers) table.publicMap(map, v, null);
        const t2 = now();
        // partyVision alone, on a fresh copy of the map so no cache can answer it: what a first look costs.
        const fresh = { ...map, tokens: map.tokens.map((t) => ({ ...t })), walls: [...(map.walls ?? [])], doors: (map.doors ?? []).map((d) => ({ ...d })), lights: (map.lights ?? []).map((l) => ({ ...l })) };
        const t3 = now();
        table.partyVision(fresh);
        const t4 = now();
        if (round > 0) {
          steps.move.push(t2 - t0);
          steps.explore.push(t1 - t0);
          steps.publicMap.push((t2 - t1) / viewers.length);
          steps.partyVision.push(t4 - t3);
        }
        campaign = next;
      }
    }
  });
  return Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, { median: median(v), p95: percentile(v, 95) }]));
}

const results = { cpu: CPU, repeat: REPEAT, date: new Date().toISOString(), host: {}, phone: {}, laptop: {} };
for (const m of maps) results.host[m.name] = hostTimings(m);
await vite.close();

// ---------- the browser ----------

async function browserBench() {
  if (!existsSync(join(DIST, "studio.html"))) {
    console.error("Build the app first: pnpm --filter @mimicbox/companion build");
    process.exit(1);
  }
  const sharp = (await import("sharp")).default;
  const { chromium } = await import("playwright-core");

  // One floor picture, cut into tiles as the app would, shared by every scene.
  const floor = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><defs><pattern id="p" width="${CELL * 2}" height="${CELL * 2}" patternUnits="userSpaceOnUse"><rect width="${CELL * 2}" height="${CELL * 2}" fill="#6b5a48"/><rect width="${CELL}" height="${CELL}" fill="#7a6853"/><rect x="${CELL}" y="${CELL}" width="${CELL}" height="${CELL}" fill="#5e4f40"/><circle cx="${CELL / 2}" cy="${CELL / 2}" r="${CELL / 5}" fill="#8b7a63"/></pattern></defs><rect width="100%" height="100%" fill="url(#p)"/></svg>`,
  );
  const picture = await sharp(floor).png().toBuffer();
  const tiles = {};
  const tileCount = Math.ceil(SIZE / table.TILE_SIZE);
  for (let ty = 0; ty < tileCount; ty++) {
    for (let tx = 0; tx < tileCount; tx++) {
      const left = tx * table.TILE_SIZE;
      const top = ty * table.TILE_SIZE;
      const jpeg = await sharp(picture).extract({ left, top, width: Math.min(table.TILE_SIZE, SIZE - left), height: Math.min(table.TILE_SIZE, SIZE - top) }).jpeg({ quality: 70 }).toBuffer();
      tiles[`${tx}:${ty}`] = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
    }
  }
  // Creature token ids are the same on every scene's map, so one fight marks tokens on each.
  function benchFight(map) {
    const creatures = map.tokens.filter((t) => !t.memberId && Number(t.id.split("-")[1]) % 3 === 0);
    const combatants = creatures.map((t, i) => ({ id: `fighter-${t.id}`, name: t.name, initiative: 10, memberId: null, hidden: t.hidden, hp: null, tokenId: t.id, conditions: i % 2 ? [{ name: "Prone", endsRound: null }] : [{ name: "Prone", endsRound: null }, { name: "Restrained", endsRound: 5 }] }));
    return { round: 1, turnId: null, combatants };
  }
  const campaignFile = join(OUT, "bench.mimicbox-campaign");
  const file = {
    format: "mimicbox-campaign",
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    campaign: { id: "bench", name: "Benchmark keep", members: {}, rolls: [], handouts: [], maps, activeMapId: maps[0].id, ...(CONDITIONS ? { combat: benchFight(maps[0]) } : {}), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    tiles: Object.fromEntries(maps.map((m) => [m.id, tiles])),
  };
  writeFileSync(campaignFile, JSON.stringify({ ...file, checksum: table.campaignChecksum(file) }));

  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".webmanifest": "application/manifest+json", ".map": "application/json" };
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const f = join(DIST, path === "/" ? "index.html" : path);
    if (!f.startsWith(DIST) || !existsSync(f)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": types[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const { createWsRelayServer } = await import(pathToFileURL(resolve("packages/table/node_modules/@trystero-p2p/ws-relay/dist/server.mjs")).href);
  const relay = createWsRelayServer({ host: "127.0.0.1", port: 0 });
  await relay.ready;
  const relayUrl = `ws://127.0.0.1:${relay.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-features=WebRtcHideLocalIpsWithMdns"] });
  const errors = [];
  async function device(name, viewport) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && errors.push(`${name}: ${m.text()}`));
    const cdp = await context.newCDPSession(page);
    return { context, page, cdp, throttle: (rate) => cdp.send("Emulation.setCPUThrottlingRate", { rate }) };
  }
  const eventually = async (fn, message, timeout = 60000) => {
    const until = Date.now() + timeout;
    for (;;) {
      if (await fn().catch(() => false)) return;
      if (Date.now() > until) throw new Error(`Timed out: ${message}`);
      await new Promise((r) => setTimeout(r, 250));
    }
  };

  /** In the page: records requestAnimationFrame intervals until stopped. */
  const startFrames = (page) =>
    page.evaluate(() => {
      const f = (window.__frames = { times: [], on: true });
      const tick = (t) => {
        f.times.push(t);
        if (f.on) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  const stopFrames = (page) =>
    page.evaluate(() => {
      window.__frames.on = false;
      const t = window.__frames.times;
      return t.slice(1).map((x, i) => x - t[i]);
    });
  const frameStats = (intervals) => {
    const total = intervals.reduce((a, b) => a + b, 0);
    return { fps: (intervals.length / total) * 1000, p95: percentile(intervals, 95), frames: intervals.length };
  };

  /** Pans the map box by scrolling a little every frame, back and forth, for `ms`. */
  const pan = (page, box, ms) =>
    page.evaluate(
      ([selector, ms]) =>
        new Promise((done) => {
          const el = document.querySelector(selector);
          const times = [];
          let dir = 1;
          const t0 = performance.now();
          const step = (t) => {
            times.push(t);
            const maxX = el.scrollWidth - el.clientWidth;
            const maxY = el.scrollHeight - el.clientHeight;
            if ((dir > 0 && el.scrollLeft >= maxX - 1) || (dir < 0 && el.scrollLeft <= 1)) dir = -dir;
            el.scrollLeft += 24 * dir;
            el.scrollTop = Math.max(0, Math.min(maxY, el.scrollTop + 12 * dir));
            if (t - t0 < ms) requestAnimationFrame(step);
            else done(times.slice(1).map((x, i) => x - times[i]));
          };
          requestAnimationFrame(step);
        }),
      [box, ms],
    );
  /**
   * Zooms in and out with the zoom buttons, a step every 250 ms. For each step returns its frame time (the click,
   * plus the frame that drew it: from the first animation frame after the click to the next one) and its main-thread
   * time (the click, plus the style, layout and paint after that first animation frame, up to a message posted from
   * it). The difference is mostly rasterising, which this machine does in software and a phone or laptop on its GPU.
   */
  const zoom = (page, root, steps) =>
    page.evaluate(
      ([root, steps]) =>
        new Promise((done) => {
          const scope = document.querySelector(root);
          const zin = scope.querySelector('[aria-label="Zoom in"]');
          const zout = scope.querySelector('[aria-label="Zoom out"]');
          const out = [];
          let n = 0;
          const step = () => {
            const t0 = performance.now();
            (Math.floor(n / 3) % 2 === 0 ? zin : zout).click();
            const took = performance.now() - t0;
            requestAnimationFrame((f1) => {
              const ch = new MessageChannel();
              ch.port1.onmessage = () => {
                const main = took + (performance.now() - f1);
                requestAnimationFrame((f2) => {
                  out.push({ frame: took + (f2 - f1), main });
                  if (++n < steps) setTimeout(step, 250);
                  else done(out);
                });
              };
              ch.port2.postMessage(0);
            });
          };
          setTimeout(step, 100);
        }),
      [root, steps],
    );
  const zoomTo = async (page, root, clicks) => {
    for (let i = 0; i < 12; i++) await page.locator(root).getByRole("button", { name: "Zoom out" }).click();
    for (let i = 0; i < clicks; i++) await page.locator(root).getByRole("button", { name: "Zoom in" }).click();
  };
  /** Drags a token back and forth over a few cells for `ms`, a pointer move every 16 ms. Returns frame intervals. */
  async function dragToken(page, token, cellPx, ms) {
    await token.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }));
    const b = await token.boundingBox();
    const x0 = b.x + b.width / 2;
    const y0 = b.y + b.height / 2;
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    await startFrames(page);
    const t0 = Date.now();
    let i = 0;
    while (Date.now() - t0 < ms) {
      const phase = (i++ % 40) / 40;
      const dx = Math.sin(phase * Math.PI * 2) * cellPx * 3;
      await Promise.all([page.mouse.move(x0 + dx, y0 + (i % 2) * 2), new Promise((r) => setTimeout(r, 16))]);
    }
    const intervals = await stopFrames(page);
    return { intervals, x0, y0 };
  }
  /** The time in ms, on a clock both pages share, when `selector`'s attribute next changes on `page`, then a frame. */
  const watch = (page, selector, attribute) =>
    page.evaluate(
      ([selector, attribute]) => {
        window.__changed = new Promise((done) => {
          const el = document.querySelector(selector);
          const before = el?.getAttribute(attribute);
          const obs = new MutationObserver(() => {
            const now = document.querySelector(selector);
            if (now && now.getAttribute(attribute) !== before) {
              obs.disconnect();
              requestAnimationFrame(() => done(performance.timeOrigin + performance.now()));
            }
          });
          obs.observe(document.body, { subtree: true, attributes: true, childList: true, attributeFilter: [attribute] });
        });
      },
      [selector, attribute],
    );
  const changedAt = (page) => page.evaluate(() => Promise.race([window.__changed, new Promise((r) => setTimeout(() => r(null), 15000))]));
  const markUp = (page) =>
    page.evaluate(() => {
      window.__upAt = new Promise((done) => window.addEventListener("pointerup", () => done(performance.timeOrigin + performance.now()), { capture: true, once: true }));
    });

  const dm = await device("DM", { width: 1366, height: 900 });
  const player = await device("Player", { width: 390, height: 844 });
  const dmTo = async (place) => {
    const mode = place === "play" ? "Play" : "Prepare";
    const switcher = dm.page.getByRole("group", { name: "Mode" }).getByRole("button", { name: mode });
    if ((await switcher.getAttribute("aria-pressed")) !== "true") await switcher.click();
    if (place === "play") return;
    const names = { maps: "Maps", players: "Players" };
    const tab = dm.page.getByRole("navigation", { name: "Prepare" }).getByRole("button", { name: names[place], exact: true });
    if ((await tab.getAttribute("aria-pressed")) !== "true") await tab.click();
  };
  try {
    // The DM opens the benchmark campaign and the player joins with Wren.
    await dm.page.goto(`${base}studio.html?relay=${encodeURIComponent(relayUrl)}`);
    const chooser = dm.page.waitForEvent("filechooser");
    await dm.page.getByRole("button", { name: "Import a campaign" }).click();
    await (await chooser).setFiles(campaignFile);
    await dm.page.getByRole("heading", { name: "Benchmark keep" }).waitFor();
    await dmTo("players");
    const invite = await dm.page.getByRole("textbox", { name: "Invite link" }).inputValue();
    await player.page.goto(base);
    await player.page.getByText("Your vault is empty").waitFor();
    const vault = player.page.waitForEvent("filechooser");
    await player.page.getByRole("button", { name: "Import a file" }).click();
    await (await vault).setFiles(join(FIXTURES, "wren.mimicbox-character"));
    await player.page.getByText(/^Imported /).waitFor();
    await player.page.goto(invite);
    await player.page.getByLabel("Your name at the table").fill("Pat");
    await player.page.getByRole("button", { name: "Join the game" }).click();
    await eventually(async () => /At Benchmark keep/.test(await player.page.locator(".sheet-top").innerText()), "the player connects");
    await eventually(async () => /Wren Ashdown/.test(await dm.page.locator("main").innerText()), "the DM sees Wren");

    for (const m of maps) {
      console.log(`  scene ${m.name}`);
      await dmTo("maps");
      await dm.page.getByRole("group", { name: "Your maps" }).getByRole("button", { name: new RegExp(`^${m.name}`) }).click();
      const dmMap = dm.page.getByRole("group", { name: `${m.name}, as you see it` });
      await dmMap.waitFor();
      await dm.page.getByRole("button", { name: /^Add party tokens/ }).click();
      await dmMap.getByRole("button", { name: "Wren Ashdown" }).waitFor();
      if (m.dark) await dm.page.getByLabel("Light Wren Ashdown carries").selectOption({ label: "Lantern, 60 ft" });
      const show = dm.page.getByRole("button", { name: "Show this map to players" });
      if (await show.count()) await show.click();
      await eventually(async () => (await dmMap.locator(".map-surface > img").count()) === 64, "the DM's map has all its tiles");
      const dmTokens = await dmMap.locator(".token").count();

      if ((await player.page.locator(".table-view").count()) === 0) await player.page.getByRole("button", { name: "Map", exact: true }).click();
      const playerMap = player.page.getByRole("group", { name: `${m.name}, the parts you can see` });
      await eventually(async () => (await playerMap.locator(".map-surface > img").count()) === 64, "the player receives every tile", 120000);
      await eventually(async () => (await playerMap.getByRole("button", { name: "Wren Ashdown" }).count()) === 1, "the player sees their token");
      const playerTokens = await playerMap.locator(".token").count();
      const scene = { dmTokens, playerTokens, cells: table.columns(m) * table.rows(m), walls: m.walls.length, lights: m.lights?.length ?? 0 };

      if (CSS) for (const p of [player.page, dm.page]) await p.addStyleTag({ content: CSS });
      // ----- The phone: the player's table view, throttled -----
      const phone = { ...scene, pan: [], zoom: [], drag: [], moveSeenByDm: [], moveRoundTrip: [] };
      const pRoot = ".table-view .map-view";
      for (let r = 0; r < REPEAT; r++) {
        await player.throttle(CPU);
        await zoomTo(player.page, pRoot, 6);
        phone.pan.push(frameStats(await pan(player.page, `${pRoot} .map-box`, 2500)));
        if (TRACE && r === 0) await browser.startTracing(player.page, { path: join(OUT, `trace-phone-zoom-${m.name}.json`) });
        phone.zoom.push(...(await zoom(player.page, pRoot, 24)));
        if (TRACE && r === 0) await browser.stopTracing();
        await zoomTo(player.page, pRoot, 6);
        const own = playerMap.getByRole("button", { name: "Wren Ashdown" });
        const cellPx = (await own.boundingBox()).width / 0.84;
        const { intervals, x0, y0 } = await dragToken(player.page, own, cellPx, 2500);
        phone.drag.push(frameStats(intervals));
        // Drop it one or two cells away from where it started, alternating, and time the host's answer.
        const target = { x: x0 + cellPx * (r % 2 ? -1 : 2), y: y0 };
        await player.page.mouse.move(target.x, target.y);
        await watch(dm.page, `[aria-label="${m.name}, as you see it"] .token[aria-label="Wren Ashdown"]`, "style");
        if (m.dark) await watch(player.page, ".table-view .map-overlay .darkness", "d");
        await markUp(player.page);
        await player.page.mouse.up();
        const up = await player.page.evaluate(() => window.__upAt);
        const seenByDm = await changedAt(dm.page);
        phone.moveSeenByDm.push(seenByDm ? seenByDm - up : NaN);
        if (m.dark) {
          const back = await changedAt(player.page);
          phone.moveRoundTrip.push(back ? back - up : NaN);
        }
        await player.throttle(1);
        await player.page.waitForTimeout(500);
      }
      results.phone[m.name] = phone;

      // ----- The laptop: the DM's map editor, full speed -----
      const laptop = { ...scene, pan: [], zoom: [], drag: [], drop: [] };
      const dRoot = `[aria-label="${m.name}, as you see it"]`;
      const dView = `.map-view:has(${dRoot})`;
      for (let r = 0; r < REPEAT; r++) {
        await zoomTo(dm.page, dView, 6);
        laptop.pan.push(frameStats(await pan(dm.page, `${dView} .map-box`, 2500)));
        if (TRACE && r === 0) await browser.startTracing(dm.page, { path: join(OUT, `trace-laptop-zoom-${m.name}.json`) });
        laptop.zoom.push(...(await zoom(dm.page, dView, 24)));
        if (TRACE && r === 0) await browser.stopTracing();
        await zoomTo(dm.page, dView, 6);
        const goblin = dmMap.getByRole("button", { name: /^Goblin 120(,|$)/ });
        const cellPx = (await goblin.boundingBox()).width / 0.84;
        const { intervals, x0, y0 } = await dragToken(dm.page, goblin, cellPx, 2500);
        laptop.drag.push(frameStats(intervals));
        await dm.page.mouse.move(x0 + cellPx * (r % 2 ? -1 : 1), y0);
        await watch(dm.page, `${dRoot} .token[aria-label^="Goblin 120"]`, "style");
        await markUp(dm.page);
        await dm.page.mouse.up();
        const up = await dm.page.evaluate(() => window.__upAt);
        // The drop is drawn during the drag; this is when the DM's page has applied the move and painted again.
        const done = await dm.page.evaluate(() => new Promise((r) => setTimeout(() => requestAnimationFrame(() => r(performance.timeOrigin + performance.now())), 0)));
        laptop.drop.push(done - up);
        await dm.page.waitForTimeout(300);
      }
      results.laptop[m.name] = laptop;
      // The next scene starts without this map's tokens on screen.
      await dm.page.getByRole("button", { name: "Stop showing this map" }).click().catch(() => {});
    }
    if (errors.length) throw new Error(`Console errors: ${errors.join(" | ")}`);
  } finally {
    await player.page.screenshot({ path: join(OUT, "player.png") }).catch(() => {});
    await dm.page.screenshot({ path: join(OUT, "dm.png") }).catch(() => {});
    await browser.close();
    await relay.close();
    server.close();
  }
}

if (!HOST_ONLY) await browserBench();

// ---------- the report ----------

const PHONE_FPS = 30;
const LAPTOP_FPS = 60;
const MOVE_MS = 100;
const HOST_MS = 16;
const rows = [];
const pass = (ok) => (ok ? "pass" : "FAIL");
const fps = (list) => median(list.map((s) => s.fps));
const p95 = (list) => median(list.map((s) => s.p95));
for (const name of SCENES) {
  const h = results.host[name];
  rows.push([name, "host", "explore after a move", `${h.explore.median.toFixed(1)} ms`, `p95 ${h.explore.p95.toFixed(1)} ms`, "", ""]);
  rows.push([name, "host", "publicMap, per viewer", `${h.publicMap.median.toFixed(1)} ms`, `p95 ${h.publicMap.p95.toFixed(1)} ms`, "", ""]);
  rows.push([name, "host", "partyVision, first look", `${h.partyVision.median.toFixed(1)} ms`, `p95 ${h.partyVision.p95.toFixed(1)} ms`, "", ""]);
  rows.push([name, "host", "move + 5 views", `${h.move.median.toFixed(1)} ms`, `p95 ${h.move.p95.toFixed(1)} ms`, `≤ ${HOST_MS} ms`, pass(h.move.median <= HOST_MS)]);
  for (const [dev, target] of [["phone", PHONE_FPS], ["laptop", LAPTOP_FPS]]) {
    const d = results[dev][name];
    if (!d) continue;
    const label = dev === "phone" ? `phone ${CPU}x` : "laptop";
    const tokens = dev === "phone" ? d.playerTokens : d.dmTokens;
    for (const k of ["pan", "drag"]) {
      const v = fps(d[k]);
      // A 2.5 second run that misses one frame in 150 reads 59.6 fps: count within 3% of the target as meeting it.
      rows.push([name, label, `${k} (${tokens} tokens)`, `${v.toFixed(1)} fps`, `p95 ${p95(d[k]).toFixed(1)} ms`, `≥ ${target} fps`, pass(v >= target * 0.97)]);
    }
    // Frame times come in whole frames (16.7, 33.3, 50 ms), so the mean says more than the median.
    const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const z = mean(d.zoom.map((x) => x.frame));
    const zm = mean(d.zoom.map((x) => x.main));
    rows.push([name, label, `zoom step frame (${tokens} tokens)`, `${z.toFixed(1)} ms mean`, `p95 ${percentile(d.zoom.map((x) => x.frame), 95).toFixed(1)} ms`, `≤ ${(1000 / target).toFixed(1)} ms`, pass(z <= (1000 / target) * 1.03)]);
    rows.push([name, label, "zoom step, main thread only", `${zm.toFixed(1)} ms mean`, `p95 ${percentile(d.zoom.map((x) => x.main), 95).toFixed(1)} ms`, `≤ ${(1000 / target).toFixed(1)} ms`, pass(zm <= 1000 / target)]);
    if (dev === "phone") {
      const seen = median(d.moveSeenByDm);
      rows.push([name, label, "move: on the DM's map", `${seen.toFixed(0)} ms`, "", `≤ ${MOVE_MS} ms`, pass(seen <= MOVE_MS)]);
      if (d.moveRoundTrip.length) {
        const rt = median(d.moveRoundTrip);
        rows.push([name, label, "move: player's sight redrawn", `${rt.toFixed(0)} ms`, "", `≤ ${MOVE_MS * 2} ms`, pass(rt <= MOVE_MS * 2)]);
      }
    } else {
      const drop = median(d.drop);
      rows.push([name, label, "drop: applied and painted", `${drop.toFixed(0)} ms`, "", `≤ ${MOVE_MS} ms`, pass(drop <= MOVE_MS)]);
    }
  }
}
const head = ["scene", "device", "measure", "median", "spread", "target", "result"];
const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
const line = (r) => `| ${r.map((c, i) => String(c).padEnd(widths[i])).join(" | ")} |`;
console.log(`\nMap benchmark, ${results.date}; phone = 390x844 at ${CPU}x CPU slowdown, laptop = 1366x900 at full speed; medians of ${REPEAT} runs\n`);
console.log(line(head));
console.log(`| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`);
for (const r of rows) console.log(line(r));
const stamp = results.date.replace(/[:.]/g, "-");
writeFileSync(join(OUT, `results-${stamp}.json`), JSON.stringify(results, null, 2));
console.log(`\nRaw results in ${join(OUT, `results-${stamp}.json`)}`);
