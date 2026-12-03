#!/usr/bin/env node
/**
 * End-to-end check of the DM's library, against the production build: a map and an encounter saved from one
 * campaign, added to a new one and run there; a creature of the DM's own written in the library, found in the
 * bestiary search, put in the encounter and fought, its attack rolled in secret; and the library moved to another
 * computer as a file. A player is in the second game, to check nothing from the library reaches them.
 *
 *   pnpm --filter @mimicbox/companion build && node tests/e2e/library.mjs
 */
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const DIST = resolve("apps/companion/dist");
const SHOTS = resolve("tests/e2e/screenshots/library");
const FIXTURES = resolve("tests/e2e/fixtures");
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
const studio = `${base}studio.html?relay=${encodeURIComponent(relayUrl)}`;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--disable-features=WebRtcHideLocalIpsWithMdns"],
});
const errors = [];
async function device(name, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, acceptDownloads: true });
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
const text = (page) => page.locator("main").innerText();
async function eventually(fn, message, timeout = 20000) {
  const until = Date.now() + timeout;
  for (;;) {
    if (await fn().catch(() => false)) return check(true, message);
    if (Date.now() > until) return check(false, message);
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
  const names = { maps: "Maps", encounters: "Encounters", library: "Library", players: "Players" };
  const tab = page.getByRole("navigation", { name: "Prepare" }).getByRole("button", { name: names[place], exact: true });
  if ((await tab.getAttribute("aria-pressed")) !== "true") await tab.click();
}

async function newCampaign(page, name) {
  await page.goto(studio);
  await page.getByLabel("Campaign name").fill(name);
  await page.getByRole("button", { name: "Create campaign" }).click();
  await page.getByRole("heading", { name }).waitFor();
}

const dm = await device("DM", { width: 1366, height: 900 });
const alice = await device("Alice", { width: 390, height: 844 });

try {
  // ----- A map and an encounter, saved from one campaign to the library -----
  await newCampaign(dm.page, "The Sunken Bell");
  await dmTo(dm.page, "maps");
  const mapChooser = dm.page.waitForEvent("filechooser");
  await dm.page.getByRole("button", { name: "Add a map" }).click();
  await (await mapChooser).setFiles(join(FIXTURES, "docks.png"));
  await dm.page.getByRole("button", { name: /^docks/ }).waitFor({ timeout: 20000 });
  await dm.page.getByText("Grid", { exact: true }).click();
  await dm.page.getByLabel("Square size (px)").fill("100");
  await dm.page.getByRole("button", { name: "Apply grid" }).click();
  await dmTo(dm.page, "encounters");
  await dm.page.getByRole("button", { name: "New encounter" }).click();
  let form = dm.page.getByRole("region", { name: "Encounter" });
  await form.getByLabel("Encounter name").fill("Docks ambush");
  await form.getByLabel("Map").selectOption({ label: "docks" });
  await form.locator("summary", { hasText: "Add from the bestiary" }).click();
  await form.getByLabel("How many", { exact: true }).fill("2");
  await form.getByLabel("Search the bestiary").fill("goblin war");
  await form.getByRole("button", { name: "Add 2 Goblin Warrior" }).click();
  await form.getByRole("button", { name: "Save encounter" }).click();
  check(/2 Goblin Warrior/.test(await dm.page.getByRole("region", { name: "Encounters" }).innerText()), "the DM prepares a map and an encounter on it in The Sunken Bell");

  await dmTo(dm.page, "library");
  await eventually(async () => /Your library is empty/.test(await text(dm.page)), "Prepare → Library starts with an empty library");
  const saveBox = dm.page.getByRole("region", { name: "Save to your library" });
  await saveBox.getByRole("group", { name: "Encounters" }).getByLabel("Docks ambush").check();
  check(await saveBox.getByRole("group", { name: "Maps" }).getByLabel("docks").isChecked(), "ticking the encounter ticks its map");
  await saveBox.getByRole("button", { name: "Save to your library" }).click();
  const savedNote = await saveBox.getByRole("status").innerText();
  check(/^Saved 1 map and 1 encounter to your library/.test(savedNote), `both are saved to the library (${savedNote})`);
  const addBox = dm.page.getByRole("region", { name: "Add from your library" });
  await eventually(async () => (await addBox.getByRole("group", { name: "Maps" }).getByLabel("docks").count()) === 1, "and the library offers them back right away");
  await shot(dm.page, "prepare-library");

  // ----- The DM writes a creature of their own in the library -----
  await addBox.getByRole("link", { name: "Open your library" }).click();
  await dm.page.getByRole("heading", { name: "Your library", level: 1 }).waitFor();
  const contents = dm.page.getByRole("region", { name: "In your library" });
  await eventually(async () => (await contents.getByRole("group", { name: "Maps" }).getByLabel("docks").count()) === 1 && (await contents.getByRole("group", { name: "Encounters" }).getByLabel("Docks ambush").count()) === 1, "the Library screen lists the map and the encounter");
  await dm.page.getByRole("button", { name: "New creature" }).click();
  form = dm.page.getByRole("form", { name: "New creature" });
  await form.getByLabel("Type").fill("Fey");
  await form.getByLabel("Challenge rating").selectOption("3");
  await form.getByLabel("Armor class").fill("15");
  await form.getByLabel("Hit points (dice)").fill("8d8+16");
  await form.getByLabel("Initiative bonus").fill("2");
  await form.getByLabel("Strength").fill("16");
  await form.getByLabel("Constitution").fill("14");
  await form.getByRole("button", { name: "Constitution" }).click();
  await form.getByRole("button", { name: "Add a trait or action" }).click();
  await form.getByRole("button", { name: "Add a trait or action" }).click();
  const [trait, claws] = [form.getByRole("group", { name: "Trait or action 1" }), form.getByRole("group", { name: "Trait or action 2" })];
  // Each fieldset takes its name from what is typed in it, so the name goes last.
  await trait.getByLabel("Description").fill("The hag can breathe air and water.");
  await trait.getByLabel("Name").fill("Amphibious");
  await claws.getByLabel("Kind").selectOption("Actions");
  await claws.getByLabel("Attack bonus").fill("+5");
  await claws.getByLabel("Damage dice").fill("2d6+3");
  await claws.getByLabel("Description").fill("Slashing damage, reach 5 ft.");
  await claws.getByLabel("Name").fill("Claws");
  // Saving without a name says what to fix.
  await form.getByRole("button", { name: "Save creature" }).click();
  const problem = await form.getByRole("alert").innerText();
  check(/wasn't saved[\s\S]*Give the creature a name/.test(problem), "saving with no name is refused, saying what to fix");
  await form.getByLabel("Name", { exact: true }).first().fill("Bog hag");
  const preview = dm.page.getByRole("article", { name: "Bog hag stat block" });
  await preview.waitFor();
  const previewText = await preview.innerText();
  check(/52 \(8d8 \+ 16\)/.test(previewText) && /3 \(700 XP\)/.test(previewText) && /Your own creature/.test(previewText), "the stat block beside the form works out its hit points, XP and source");
  check((await preview.getByRole("button", { name: "Roll a Con save, +4" }).count()) === 1, "and adds its proficiency bonus to the save it is proficient in");
  await shot(dm.page, "creature-editor");
  await form.getByRole("button", { name: "Save creature" }).click();
  const creatures = dm.page.getByRole("region", { name: "Your creatures" });
  await creatures.getByText("Bog hag").waitFor();
  check(/CR 3, AC 15, HP 52\. Medium Fey/.test(await creatures.innerText()), "the creature is saved in the library");
  check((await contents.getByRole("group", { name: "Your creatures" }).getByLabel("Bog hag (CR 3)").count()) === 1, "and listed among what the library holds");
  await shot(dm.page, "library");

  // ----- A new campaign takes the map and the encounter from the library -----
  await dm.page.getByRole("link", { name: "Back to your campaigns" }).click();
  await dm.page.getByRole("link", { name: "Your library" }).waitFor();
  await dm.page.getByLabel("Campaign name").fill("The Salt Road");
  await dm.page.getByRole("button", { name: "Create campaign" }).click();
  await dm.page.getByRole("heading", { name: "The Salt Road" }).waitFor();
  const invite = await dm.page.getByRole("textbox", { name: "Invite link" }).inputValue();
  await alice.page.goto(base);
  await alice.page.getByText("Your vault is empty").waitFor();
  const chooser = alice.page.waitForEvent("filechooser");
  await alice.page.getByRole("button", { name: "Import a file" }).click();
  await (await chooser).setFiles(join(FIXTURES, "wren.mimicbox-character"));
  await alice.page.getByText(/^Imported /).waitFor();
  await alice.page.goto(invite);
  await alice.page.getByLabel("Your name at the table").fill("Alice");
  await alice.page.getByRole("button", { name: "Join the game" }).click();
  await eventually(async () => /At The Salt Road/.test(await alice.page.locator(".sheet-top").innerText()), "Alice joins The Salt Road with Wren");

  await dmTo(dm.page, "library");
  const fromLibrary = dm.page.getByRole("region", { name: "Add from your library" });
  await fromLibrary.getByRole("group", { name: "Encounters" }).getByLabel("Docks ambush").check();
  check(await fromLibrary.getByRole("group", { name: "Maps" }).getByLabel("docks").isChecked(), "in The Salt Road, ticking the library's encounter ticks its map");
  await fromLibrary.getByRole("button", { name: "Add to The Salt Road" }).click();
  const addedNote = await fromLibrary.getByRole("status").innerText();
  check(/^Added 1 map and 1 encounter to The Salt Road, hidden from players/.test(addedNote), `they are added, hidden (${addedNote})`);
  await dmTo(dm.page, "maps");
  await dm.page.getByRole("button", { name: /^docks/ }).click();
  const map = dm.page.getByRole("group", { name: "docks, as you see it" });
  await eventually(async () => (await map.locator(".map-surface > img").count()) === 6, "the map arrives with its picture, all six tiles");
  check(/0 of 66 squares revealed/.test(await text(dm.page)), "and nothing revealed");
  await alice.page.getByRole("button", { name: "Map", exact: true }).click();
  await alice.page.locator(".table-view").waitFor();
  check(!/docks/.test(await alice.page.locator("body").innerText()), "Alice sees no map: the copy isn't on the table");
  await alice.page.getByRole("navigation", { name: "Sheet sections" }).getByRole("button", { name: "Actions" }).click();

  // ----- The DM's creature joins the encounter from the bestiary search -----
  await dmTo(dm.page, "encounters");
  await dm.page.getByRole("button", { name: "Edit Docks ambush" }).click();
  form = dm.page.getByRole("region", { name: "Encounter" });
  check((await form.getByLabel("Map").inputValue()) !== "", "the encounter is still on the copied map");
  await form.locator("summary", { hasText: "Add from the bestiary" }).click();
  await form.getByLabel("Search the bestiary").fill("bog");
  const match = form.getByRole("list", { name: "Monsters" }).getByRole("listitem").filter({ hasText: "Bog hag" });
  await match.waitFor();
  check(/Your creature/.test(await match.innerText()) && /CR 3, AC 15, HP 52/.test(await match.innerText()), "searching the bestiary finds the DM's creature, marked as theirs");
  await form.getByLabel("Search the bestiary").fill("goblin");
  await eventually(async () => /Goblin Boss/.test(await form.getByRole("list", { name: "Monsters" }).innerText()), "next to the SRD's monsters");
  await form.getByLabel("Search the bestiary").fill("hag");
  await shot(dm.page, "bestiary-own-creature");
  await form.getByRole("list", { name: "Monsters" }).getByRole("button", { name: "Add Bog hag" }).click();
  const hagRow = form.getByRole("list", { name: "Creatures in this encounter" }).getByRole("listitem").filter({ hasText: "Bog hag" });
  check(/AC 15, HP 52 \(8d8\+16\), initiative \+2, 700 XP each/.test(await hagRow.innerText()), "the creature joins the encounter with its numbers");
  await hagRow.getByRole("button", { name: "Seen" }).click();
  await form.getByRole("button", { name: "Save encounter" }).click();
  check(/2 Goblin Warrior, 1 Bog hag \(hidden\)/.test(await dm.page.getByRole("region", { name: "Encounters" }).innerText()), "hidden from players");

  // ----- Run it: the creature fights, and its attack rolls in secret -----
  await dmTo(dm.page, "play", "Fight");
  await dm.page.getByRole("button", { name: "Run Docks ambush" }).click();
  const order = dm.page.getByRole("list", { name: "Initiative order" });
  await eventually(async () => /Bog hag/.test(await order.innerText()) && (await order.getByText(/^Goblin Warrior \d$/).count()) === 2, "Run starts the fight with the goblins and the DM's creature");
  check(/Bog hag[\s\S]*Hidden from players, AC 15/.test(await order.innerText()), "the creature is hidden, with its armor class");
  await eventually(async () => (await alice.page.locator(".combat-banner").count()) === 1, "Alice's sheet shows the fight");
  check(!/Bog hag/.test(await alice.page.locator("body").innerText()), "but not the hidden creature");
  await dm.page.getByRole("button", { name: "Stat block for Bog hag" }).click();
  const block = dm.page.getByRole("dialog").getByRole("article", { name: "Bog hag stat block" });
  await block.waitFor();
  check(/Your own creature, from your library/.test(await block.innerText()), "its stat block opens in the fight, marked as the DM's own");
  await block.getByRole("button", { name: "Roll Claws attack, +5" }).click();
  const rolled = await block.getByRole("status").innerText();
  const hit = Number(/Claws attack: (\d+)/.exec(rolled)?.[1]);
  check(hit >= 6 && hit <= 25 && /Only you see this roll/.test(rolled), `its attack rolls 1d20+5 in secret (${rolled.split(".")[0]})`);
  await block.getByRole("button", { name: "Roll Claws damage, 10 (2d6 + 3)" }).click();
  const dmg = Number(/Claws damage: (\d+)/.exec(await block.getByRole("status").innerText())?.[1]);
  check(dmg >= 5 && dmg <= 15, `and its damage rolls 2d6+3 (${dmg})`);
  await shot(dm.page, "fight-stat-block");
  // The roll tumbles as 3D dice; a tap clears them, then Escape closes the stat block.
  if (await dm.page.locator(".dice-tumble").count()) {
    await dm.page.locator(".dice-tumble").dispatchEvent("pointerdown");
    await dm.page.locator(".dice-tumble").waitFor({ state: "detached" });
  }
  await dm.page.keyboard.press("Escape");
  await playTab(dm.page, "Chat");
  await eventually(async () => /Claws attack/.test(await dm.page.locator("body").innerText()), "the DM's roll log keeps the secret rolls");
  await alice.page.waitForTimeout(1000);
  check(!/Claws|Bog hag/.test(await alice.page.locator("body").innerText()), "Alice never sees the creature's rolls or name");

  // ----- The library moves to another computer as a file -----
  await dm.page.goto(`${studio}#/library`);
  await dm.page.getByRole("heading", { name: "Your library", level: 1 }).waitFor();
  const [download] = await Promise.all([dm.page.waitForEvent("download"), dm.page.getByRole("button", { name: "Download the library" }).click()]);
  check(/\.mimicbox-library$/.test(download.suggestedFilename()), `the library downloads as ${download.suggestedFilename()}`);
  const libraryPath = join(SHOTS, "library.mimicbox-library");
  await download.saveAs(libraryPath);
  const file = JSON.parse(readFileSync(libraryPath, "utf8"));
  check(file.format === "mimicbox-library" && file.formatVersion === 1 && /^fnv1a64:/.test(file.checksum), "with a format, a version and a checksum");
  check(file.library.maps.length === 1 && Object.keys(file.tiles[file.library.maps[0].id]).length === 6 && file.library.creatures[0].name === "Bog hag", "holding the map with its tiles, the encounter and the creature");

  const laptop = await device("DM's other computer", { width: 390, height: 844 });
  await laptop.page.goto(`${studio}#/library`);
  await laptop.page.getByRole("heading", { name: "Your library", level: 1 }).waitFor();
  // A damaged copy is refused and changes nothing.
  const damaged = join(SHOTS, "damaged.mimicbox-library");
  writeFileSync(damaged, JSON.stringify({ ...file, library: { ...file.library, encounters: [] } }));
  let pick = laptop.page.waitForEvent("filechooser");
  await laptop.page.getByRole("button", { name: "Import a library" }).click();
  await (await pick).setFiles(damaged);
  await eventually(async () => /damaged or changed after it was saved, so nothing was imported/.test(await laptop.page.getByRole("alert").innerText()), "a damaged library file is refused, saying so");
  pick = laptop.page.waitForEvent("filechooser");
  await laptop.page.getByRole("button", { name: "Import a library" }).click();
  await (await pick).setFiles(libraryPath);
  const importNote = laptop.page.getByRole("region", { name: "Move or share" }).getByRole("status");
  await importNote.waitFor();
  check(/Imported 1 map, 1 encounter and 1 of your creatures into your library/.test(await importNote.innerText()), `the other computer imports it (${await importNote.innerText()})`);
  check(/Bog hag/.test(await laptop.page.getByRole("region", { name: "Your creatures" }).innerText()), "with the DM's creature");
  await shot(laptop.page, "library-imported-phone");
  // And a campaign there can use it, tiles and all.
  await newCampaign(laptop.page, "The Long Night");
  await dmTo(laptop.page, "library");
  const there = laptop.page.getByRole("region", { name: "Add from your library" });
  await there.getByRole("group", { name: "Encounters" }).getByLabel("Docks ambush").check();
  await there.getByRole("group", { name: "Your creatures" }).getByLabel("Bog hag (CR 3)").check();
  await there.getByRole("button", { name: "Add to The Long Night" }).click();
  check(/Added 1 map, 1 encounter and 1 of your creatures/.test(await there.getByRole("status").innerText()), "a campaign on the other computer adds the encounter and the creature");
  await dmTo(laptop.page, "encounters");
  await laptop.page.getByRole("button", { name: "Edit Docks ambush" }).click();
  await laptop.page.getByRole("region", { name: "Encounter" }).locator("summary", { hasText: "Add from the bestiary" }).click();
  await laptop.page.getByRole("region", { name: "Encounter" }).getByLabel("Search the bestiary").fill("bog");
  await laptop.page.getByRole("region", { name: "Encounter" }).getByRole("button", { name: "Add Bog hag" }).waitFor();
  check(true, "and its bestiary search finds the creature there");
  await laptop.page.getByRole("button", { name: "Cancel" }).click();
  await dmTo(laptop.page, "maps");
  await laptop.page.getByRole("button", { name: /^docks/ }).click();
  await eventually(async () => (await laptop.page.getByRole("group", { name: "docks, as you see it" }).locator(".map-surface > img").count()) === 6, "and its map has all six tiles");
  await laptop.context.close();

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  console.log(`\nAll library checks passed. Screenshots in ${SHOTS}`);
} catch (e) {
  await Promise.all([shot(dm.page, "failure-dm"), shot(alice.page, "failure-alice")].map((p) => p.catch(() => {})));
  console.error(`\n${e.message}`);
  if (errors.length) console.error(`Console errors: ${errors.join(" | ")}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  await relay.close();
  server.close();
}
