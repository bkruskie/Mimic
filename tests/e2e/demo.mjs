#!/usr/bin/env node
/**
 * End-to-end check of first run: a new DM makes the demo campaign and hosts it, a new player takes a sample
 * character and joins, and the DM plays the adventure's first scenes. Checks that the demo's maps arrive as tiles,
 * its fights run, and its secrets stay secret. Uses the production build and a relay on this machine, like
 * table.mjs.
 *
 *   pnpm --filter @mimicbox/companion build && node tests/e2e/demo.mjs
 */
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const DIST = resolve("apps/companion/dist");
const SHOTS = resolve("tests/e2e/screenshots/demo");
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
const errors = [];
async function device(name, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${name}: ${m.text()}`));
  return { context, page };
}
let step = 0;
const shot = (page, name) => page.screenshot({ path: join(SHOTS, `${String(++step).padStart(2, "0")}-${name}.png`) });
const check = (cond, message) => {
  if (!cond) throw new Error(`Check failed: ${message}`);
  console.log(`  ok  ${message}`);
};
async function eventually(fn, message, timeout = 20000) {
  const until = Date.now() + timeout;
  for (;;) {
    if (await fn().catch(() => false)) return check(true, message);
    if (Date.now() > until) return check(false, message);
    await new Promise((r) => setTimeout(r, 250));
  }
}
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
  const names = { world: "World", maps: "Maps", encounters: "Encounters", handouts: "Handouts", scenes: "Scenes", players: "Players" };
  const tab = page.getByRole("navigation", { name: "Prepare" }).getByRole("button", { name: names[place], exact: true });
  if ((await tab.getAttribute("aria-pressed")) !== "true") await tab.click();
}
/** Everything the player's device holds that a secret could hide in: the page's text and its stored game copy. */
async function playerKnows(page) {
  return page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    const out = [document.body.innerText];
    for (const { name } of dbs) {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      for (const store of db.objectStoreNames) {
        const all = await new Promise((res) => {
          const r = db.transaction(store).objectStore(store).getAll();
          r.onsuccess = () => res(r.result);
          r.onerror = () => res([]);
        });
        out.push(JSON.stringify(all));
      }
      db.close();
    }
    return out.join("\n");
  });
}
const SECRETS = /Lantern Men|wreckers|glassmaker|taken silver from|Crabs in the pool|lighthouse lens|Giant Crab|Ambush: bandits|Trapdoor to the cistern/;

const dm = await device("DM", { width: 1366, height: 900 });
const ana = await device("Ana", { width: 390, height: 844 });

try {
  // ----- A new DM: the campaign list offers the demo -----
  await dm.page.goto(`${base}studio.html?relay=${encodeURIComponent(relayUrl)}`);
  await dm.page.getByRole("heading", { name: "New here? Try the demo campaign" }).waitFor();
  await shot(dm.page, "dm-first-run");
  await dm.page.getByRole("button", { name: "Try the demo campaign" }).click();
  await dm.page.getByRole("heading", { name: "The Dark Lamp (demo)" }).waitFor({ timeout: 30000 });
  check(/The demo campaign is yours to change or delete/.test(await dm.page.locator("body").innerText()), "the demo campaign opens with a note on where to start");
  const invite = await dm.page.getByRole("textbox", { name: "Invite link" }).inputValue();
  check(/#\/join\/[\w-]+$/.test(invite), "and is hosted with an invite link like any campaign");
  await shot(dm.page, "dm-demo-players");

  await dmTo(dm.page, "scenes");
  const plan = await dm.page.locator("main").innerText();
  check(/The Dark Lamp[\s\S]*A dark harbour[\s\S]*Trouble on Netmender's Row[\s\S]*Under the chandlery[\s\S]*Light on the water/.test(plan), "its adventure has four scenes in order");
  await shot(dm.page, "dm-demo-scenes");
  await dmTo(dm.page, "maps");
  const docksMap = dm.page.getByRole("group", { name: "Netmender's Row, as you see it" });
  await eventually(async () => docksMap.locator(".map-surface > img").evaluateAll((imgs) => imgs.length === 12 && imgs.every((i) => i.complete && i.naturalWidth > 0)), "the docks map was drawn in the browser and cut into its 12 tiles");
  check(/0 of 504 squares revealed/.test(await dm.page.locator("main").innerText()), "with nothing revealed");
  await shot(dm.page, "dm-demo-docks");
  await dm.page.getByRole("button", { name: "The old cistern" }).click();
  const cisternMap = dm.page.getByRole("group", { name: "The old cistern, as you see it" });
  await eventually(async () => cisternMap.locator(".map-surface > img").evaluateAll((imgs) => imgs.length === 9 && imgs.every((i) => i.complete && i.naturalWidth > 0)), "and the cistern into its 9");
  await shot(dm.page, "dm-demo-cistern");
  await dmTo(dm.page, "world");
  check(/Saltmere harbour[\s\S]*Marla Quill[\s\S]*Teodric Venn/.test(await dm.page.locator("main").innerText()), "the world has the harbour and its people");
  await dm.page.getByRole("navigation", { name: "World entries" }).getByRole("button", { name: "Saltmere harbour" }).click();
  const page = dm.page.getByRole("article", { name: "Saltmere harbour" });
  await eventually(async () => page.locator("img").evaluateAll((imgs) => imgs.length === 1 && imgs[0].naturalWidth === 1600), "the harbour's page has its picture, drawn in the browser");
  await shot(dm.page, "dm-demo-world");

  // ----- A new player: the empty vault offers sample characters -----
  await ana.page.goto(base);
  await ana.page.getByText("Your vault is empty").waitFor();
  check((await ana.page.locator(".sample-list li").count()) === 3, "a new player's empty vault offers three sample characters");
  await shot(ana.page, "player-first-run");
  await ana.page.getByRole("button", { name: /^I Ilsa Fenwick/ }).click();
  await ana.page.getByRole("heading", { name: "Ilsa Fenwick" }).waitFor();
  check(!/choices are still open|Choose /.test(await ana.page.locator(".sheet-top").innerText()), "Ilsa opens as a finished sheet with no choices left");
  await shot(ana.page, "player-sample-sheet");
  await ana.page.goto(invite);
  await ana.page.getByLabel("Your name at the table").fill("Ana");
  await ana.page.getByRole("button", { name: "Join the game" }).click();
  await ana.page.getByRole("heading", { name: "Ilsa Fenwick" }).waitFor();
  await eventually(async () => /At The Dark Lamp \(demo\)/.test(await ana.page.locator(".sheet-top").innerText()), "Ana joins the demo game with the sample character");
  await dmTo(dm.page, "players");
  await eventually(async () => /Ilsa Fenwick[\s\S]*Played by Ana/.test(await dm.page.locator("main").innerText()), "the DM sees Ilsa join");

  // ----- The DM begins the first scene: its map goes up and the party's token shows the street -----
  await dmTo(dm.page, "play", "Session");
  const sceneBox = dm.page.getByRole("region", { name: "Scene", exact: true });
  await sceneBox.getByRole("button", { name: "Begin A dark harbour" }).click();
  await eventually(async () => /The Dark Lamp, scene 1 of 4/.test(await sceneBox.innerText()), "Play begins the first scene with the DM's notes");
  await dm.page.getByRole("button", { name: "Add party tokens (Ilsa Fenwick)" }).click();
  await ana.page.getByRole("button", { name: "Map", exact: true }).click();
  const anaMap = ana.page.getByRole("group", { name: "Netmender's Row, the parts you can see" });
  await eventually(async () => anaMap.locator(".map-surface > img").evaluateAll((imgs) => imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0)), "the scene's map shows for the player, as tiles");
  await playTab(dm.page, "Map");
  const revealed = Number(/(\d+) of 504 squares revealed/.exec(await dm.page.locator(".studio-play").innerText())?.[1]);
  check(revealed > 100 && revealed < 504, `her token reveals what it can see from the street (${revealed} of 504 squares), not the rooms behind closed doors`);
  // The harbour office's floor (square 3,3, inside the first tile) reaches her painted over.
  const office = await anaMap.locator(".map-surface > img").first().evaluate((img) => {
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(3 * 64 + 32, 3 * 64 + 20, 1, 1).data.slice(0, 3)];
  });
  check(office.every((v) => v < 40), `and the rooms inside reach her painted over (${office.join(", ")})`);
  check(/Harbour office/.test(await anaMap.innerText()) && !/Ambush|Trapdoor/.test(await anaMap.innerText()), "she sees the street's pins, not the DM's");
  await shot(ana.page, "player-docks");
  await shot(dm.page, "dm-play-scene-1");
  await playTab(dm.page, "Session");
  const art = dm.page.getByRole("list", { name: "Pictures for the table" });
  await eventually(async () => art.locator("img").evaluateAll((imgs) => imgs.length === 2 && imgs.every((i) => i.naturalWidth > 0)), "Play has the demo's two pictures for the table display");

  // A world page from the scene, and its first paragraph: the secrets under it stay with the DM.
  await sceneBox.getByRole("button", { name: "Reveal Marla Quill" }).click();
  await sceneBox.getByRole("button", { name: "Show Notice from the harbour office" }).click();
  await dmTo(dm.page, "world");
  await dm.page.getByRole("navigation", { name: "World entries" }).getByRole("button", { name: "Marla Quill" }).click();
  await dm.page.getByRole("button", { name: "Paragraph only for you. Show it to players." }).first().click();
  await eventually(async () => (await ana.page.getByRole("button", { name: "Journal" }).count()) > 0, "Ana's sheet gets a journal");
  await ana.page.getByRole("button", { name: "Journal" }).click();
  const journal = ana.page.getByRole("dialog");
  await journal.getByText("Marla Quill").first().click();
  await eventually(async () => /sharp-eyed, fifty/.test(await journal.innerText()), "Ana reads Marla's first paragraph");
  check(!/silver|cellar runs deeper/.test(await journal.innerText()), "and not the secrets the DM kept back");
  await shot(ana.page, "player-journal");
  await ana.page.keyboard.press("Escape");

  // ----- The ambush, then down into the dark cistern -----
  await dmTo(dm.page, "play", "Session");
  await sceneBox.getByRole("button", { name: "Next scene: Trouble on Netmender's Row" }).click();
  await sceneBox.getByRole("button", { name: "Run Ambush on Netmender's Row" }).click();
  const order = dm.page.getByRole("list", { name: "Initiative order" });
  await eventually(async () => /Lantern Man bruiser/.test(await order.innerText()) && (await order.getByText(/^Bandit \d$/).count()) === 3, "the ambush runs: three bandits and the bruiser join the fight");
  await shot(dm.page, "dm-ambush");
  await dm.page.getByRole("button", { name: "End combat" }).click();
  await dm.page.getByRole("button", { name: "End combat" }).click();
  await sceneBox.getByRole("button", { name: "Next scene: Under the chandlery" }).click();
  const anaCistern = ana.page.getByRole("group", { name: "The old cistern, the parts you can see" });
  await eventually(async () => (await anaCistern.count()) === 1, "the next scene puts the dark cistern up for the player");
  await dm.page.getByRole("button", { name: "Add party tokens (Ilsa Fenwick)" }).click();
  await eventually(async () => anaCistern.locator(".map-surface > img").evaluateAll((imgs) => imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0)), "in the dark she sees only what light and her darkvision reach");
  await playTab(dm.page, "Map");
  const lit = Number(/(\d+) of 432 squares revealed/.exec(await dm.page.locator(".studio-play").innerText())?.[1]);
  check(lit > 10 && lit < 150, `a small part of the cistern (${lit} of 432 squares)`);
  await playTab(dm.page, "Session");
  await sceneBox.getByRole("button", { name: "Run Venn in the cistern" }).click();
  await eventually(async () => /Teodric Venn/.test(await order.innerText()) && /Giant Crab 1/.test(await order.innerText()), "Venn and the hidden crabs join the fight on the DM's side");
  await eventually(async () => /Teodric Venn/.test(await ana.page.locator("body").innerText()), "Ana sees Venn in the turn order");
  await shot(ana.page, "player-cistern");
  await shot(dm.page, "dm-cistern-fight");

  // ----- Scene events: narration as the scene begins, then a secret the party must find -----
  await dmTo(dm.page, "scenes");
  await dm.page.getByRole("button", { name: "Edit Light on the water" }).click();
  const sceneForm = dm.page.getByRole("region", { name: "Scene" });
  await sceneForm.getByRole("button", { name: "Add an event" }).click();
  let ev = sceneForm.getByRole("group", { name: "New event" });
  await ev.getByLabel("Event name").fill("The lens flares");
  await ev.getByLabel("Words to read, in the chat as narration").fill("Out on the rock, the old beacon flares green.");
  await ev.getByLabel("When").selectOption("start");
  await ev.getByRole("button", { name: "Add event" }).click();
  await sceneForm.getByRole("button", { name: "Add an event" }).click();
  ev = sceneForm.getByRole("group", { name: "New event" });
  await ev.getByLabel("Event name").fill("The keeper's log");
  await ev.getByLabel("What happens").selectOption("handout");
  await ev.getByRole("combobox", { name: /^Handout/ }).selectOption({ label: "The lighthouse keeper's log" });
  await ev.getByLabel("When").selectOption("after");
  await ev.getByRole("checkbox", { name: "A secret: it happens only if the party finds it" }).check();
  await ev.getByLabel("Check to ask for").fill("Intelligence (Investigation)");
  await ev.getByRole("button", { name: "Add event" }).click();
  await sceneForm.getByRole("button", { name: "Add an event" }).click();
  ev = sceneForm.getByRole("group", { name: "New event" });
  await ev.getByLabel("Event name").fill("The tide turns");
  await ev.getByLabel("Words to read, in the chat as narration").fill("The tide turns, and the causeway floods.");
  await ev.getByLabel("When").selectOption("time");
  await ev.getByLabel("Hour (0–23)").fill("9");
  await ev.getByRole("button", { name: "Add event" }).click();
  check(/The tide turns[\s\S]*When the clock reaches Day 1, 9:00 am/.test(await sceneForm.getByRole("list", { name: "Events" }).innerText()), "an event can wait for a time on the game clock");
  check(/The lens flares[\s\S]*When the scene begins[\s\S]*The keeper's log[\s\S]*Right after The lens flares/.test(await sceneForm.getByRole("list", { name: "Events" }).innerText()), "the DM plans two events in the last scene");
  await shot(dm.page, "dm-scene-events");
  await sceneForm.getByRole("button", { name: "Save scene" }).click();
  await dmTo(dm.page, "play", "Session");
  await sceneBox.getByRole("button", { name: "Next scene: Light on the water" }).click();
  const anaChat = ana.page.getByRole("region", { name: "Chat", exact: true });
  await eventually(async () => /old beacon flares green/.test(await anaChat.innerText()), "as the scene begins, its narration reaches Ana's chat");
  const ask = sceneBox.getByRole("group", { name: "Check for The keeper's log" });
  await eventually(async () => /ask for Intelligence \(Investigation\), DC 13/.test(await ask.innerText()), "and the secret asks the DM for the party's check");
  check(!/keeper's log/.test(await ana.page.locator("body").innerText()), "Ana doesn't have the log yet");
  await shot(dm.page, "dm-event-check");
  await ask.getByRole("button", { name: "They found it" }).click();
  await eventually(async () => (await ana.page.getByText("New handout: The lighthouse keeper's log").count()) > 0, "they find it, and the log reaches Ana");
  check(!/causeway floods/.test(await anaChat.innerText()), "the tide waits for its time");
  await dm.page.getByRole("region", { name: "Game clock" }).getByRole("button", { name: "+1 hour" }).click();
  await eventually(async () => /causeway floods/.test(await anaChat.innerText()), "the DM moves the clock to 9 am and the tide turns for Ana");

  // ----- Keys for the map tools in Play -----
  await dm.page.getByRole("group", { name: "Map tool" }).getByRole("button", { name: "Move tokens" }).click();
  await dm.page.keyboard.press("m");
  check((await dm.page.getByRole("button", { name: "Measure" }).getAttribute("aria-pressed")) === "true", "M picks Measure");
  await dm.page.keyboard.press("Shift+?");
  await dm.page.getByRole("dialog", { name: "Keys and commands" }).waitFor();
  check(/Draw[\s\S]*\/gr 1d20/.test(await dm.page.getByRole("dialog", { name: "Keys and commands" }).innerText()), "? lists the keys and the chat commands");
  await dm.page.keyboard.press("Escape");
  await dm.page.getByRole("group", { name: "Map tool" }).getByRole("button", { name: "Move tokens" }).click();

  // ----- The map maker: a room with a door, a table and a barrel, made square by square -----
  await dmTo(dm.page, "maps");
  await dm.page.getByRole("button", { name: "Make a map" }).click();
  const maker = dm.page.getByRole("region", { name: "Map maker" });
  await maker.getByLabel("Name").fill("Smugglers' den");
  const paintSquares = maker.getByRole("img", { name: "Squares to paint" });
  const cellPoint = async (x, y) => {
    await paintSquares.scrollIntoViewIfNeeded();
    const b = await paintSquares.boundingBox();
    return [b.x + ((x + 0.5) * b.width) / 24, b.y + ((y + 0.5) * b.height) / 16];
  };
  const dragCells = async (from, to) => {
    await dm.page.mouse.move(...(await cellPoint(...from)));
    await dm.page.mouse.down();
    await dm.page.mouse.move(...(await cellPoint(...to)), { steps: 6 });
    await dm.page.mouse.up();
  };
  await maker.getByRole("button", { name: "Fill a box" }).click();
  await maker.getByRole("button", { name: /^Wall/ }).click();
  await dragCells([2, 2], [10, 8]);
  await maker.getByRole("button", { name: /^Wooden floor/ }).click();
  await dragCells([3, 3], [9, 7]);
  await maker.getByRole("button", { name: "Brush" }).click();
  await maker.getByRole("button", { name: /^Door/ }).click();
  await dm.page.mouse.click(...(await cellPoint(6, 8)));
  await maker.getByRole("button", { name: /^Round table/ }).click();
  await dm.page.mouse.click(...(await cellPoint(5, 5)));
  await maker.getByRole("button", { name: /^Barrel/ }).click();
  await dm.page.mouse.click(...(await cellPoint(8, 4)));
  await maker.getByRole("button", { name: /^Brazier/ }).click();
  await dm.page.mouse.click(...(await cellPoint(4, 6)));
  await maker.getByRole("button", { name: /^Grass/ }).click();
  await maker.getByRole("button", { name: "Fill a box" }).click();
  await dragCells([12, 2], [16, 6]);
  await maker.getByRole("checkbox", { name: /A dark map/ }).check();
  await shot(dm.page, "dm-map-maker");
  await maker.getByRole("button", { name: "Save the map" }).click();
  const denMap = dm.page.getByRole("group", { name: "Smugglers' den, as you see it" });
  await eventually(async () => denMap.locator(".map-surface > img").evaluateAll((imgs) => imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0)), "saving draws the map and cuts it into tiles");
  // 9 by 7 squares of wall, less the 7 by 5 floor inside, less the door.
  check((await denMap.locator(".map-overlay .wall").count()) === 9 * 7 - 7 * 5 - 1, "its walls become the squares that block sight");
  check((await denMap.locator(".map-overlay .door").count()) === 1, "and its door a door");
  check(await dm.page.getByRole("checkbox", { name: /This map is dark/ }).isChecked(), "a dark map stays dark");
  check((await denMap.locator(".light").count()) === 1, "and its brazier becomes its light");
  await dm.page.getByRole("button", { name: "Change in the map maker" }).click();
  await maker.getByRole("button", { name: "Move or change" }).click();
  await dm.page.mouse.click(...(await cellPoint(5, 5)));
  check((await maker.getByRole("group", { name: "Round table, selected" }).count()) === 1, "the map opens again in the maker with what was placed on it");
  await maker.getByRole("button", { name: "Cancel" }).click();
  await shot(dm.page, "dm-made-map");

  // ----- A Universal VTT map: its walls and doors come with it -----
  {
    const png = readFileSync(resolve("tests/e2e/fixtures/docks.png")).toString("base64");
    const vtt = {
      format: 0.3,
      resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 11, y: 6 }, pixels_per_grid: 100 },
      // A wall down the line x = 5, with a door in it, and a lantern.
      line_of_sight: [[{ x: 5, y: 0 }, { x: 5, y: 6 }]],
      portals: [{ position: { x: 5, y: 3.5 }, closed: true }],
      lights: [{ position: { x: 2.5, y: 2.5 }, range: 6 }],
      image: png,
    };
    const dir = mkdtempSync(join(tmpdir(), "mimicbox-vtt-"));
    const path = join(dir, "Old warehouse.dd2vtt");
    writeFileSync(path, JSON.stringify(vtt));
    await dmTo(dm.page, "maps");
    await dm.page.getByLabel("Map image").setInputFiles(path);
    const warehouse = dm.page.getByRole("group", { name: "Old warehouse, as you see it" });
    await eventually(async () => warehouse.locator(".map-surface > img").evaluateAll((imgs) => imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0)), "a Universal VTT file adds its map");
    check((await warehouse.locator(".map-overlay .wall").count()) === 5 && (await warehouse.locator(".map-overlay .door").count()) === 1, "with its wall as squares beside the line, and its door");
    check(/came with 5 wall squares, 1 door and 1 light/.test(await dm.page.locator("main").innerText()), "and says what came with it, and how walls on grid lines are read");
  }

  // ----- Secrets stay secret: nothing the DM kept back is on the player's device -----
  const known = await playerKnows(ana.page);
  check(!SECRETS.test(known), `nothing secret reached the player's device${SECRETS.test(known) ? ` (found "${known.match(SECRETS)[0]}")` : ""}`);
  check(/Ilsa Fenwick/.test(known) && /Teodric Venn/.test(known), "(the search covers what she does hold: her vault and the game on screen)");

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  console.log(`\nAll demo checks passed. Screenshots in ${SHOTS}`);
} catch (e) {
  await Promise.all([shot(dm.page, "failure-dm"), shot(ana.page, "failure-ana")].map((p) => p.catch(() => {})));
  console.error(`\n${e.message}`);
  if (errors.length) console.error(`Console errors: ${errors.join(" | ")}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  await relay.close();
  server.close();
}
