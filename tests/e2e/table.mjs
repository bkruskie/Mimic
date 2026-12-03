#!/usr/bin/env node
/**
 * End-to-end check of Phase 3, connecting sheets to a DM's game, against the production build.
 *
 * The DM and two players each get their own browser profile, as on separate devices. Signalling goes through a
 * WebSocket relay started here on this machine (the same code a group can run themselves), so the test doesn't
 * depend on public relays. Game data then flows directly between the browsers over WebRTC.
 *
 *   pnpm --filter @mimicbox/companion build && node tests/e2e/table.mjs
 */
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const DIST = resolve("apps/companion/dist");
const SHOTS = resolve("tests/e2e/screenshots/table");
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

// The QR decoder the app uses, from the app's own dependencies.
const jsQR = createRequire(resolve("apps/companion/package.json"))("jsqr");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  // Let two browser profiles on one machine reach each other directly.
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
const text = (page) => page.locator("main").innerText();
async function eventually(fn, message, timeout = 20000) {
  const until = Date.now() + timeout;
  for (;;) {
    if (await fn().catch(() => false)) return check(true, message);
    if (Date.now() > until) return check(false, message);
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function bringCharacter(page, fixture) {
  await page.goto(base);
  await page.getByText("Your vault is empty").waitFor();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import a file" }).click();
  await (await chooser).setFiles(join(FIXTURES, fixture));
  await page.getByText(/^Imported /).waitFor();
}

/** The DM's studio: Play mode, or a Prepare tab (world, maps, handouts, players, campaign). */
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
  const names = { world: "World", maps: "Maps", encounters: "Encounters", handouts: "Handouts", scenes: "Scenes", sessions: "Sessions", players: "Players", campaign: "Campaign" };
  const tab = page.getByRole("navigation", { name: "Prepare" }).getByRole("button", { name: names[place], exact: true });
  if ((await tab.getAttribute("aria-pressed")) !== "true") await tab.click();
}

/** The player's table view (the map), opened from the sheet's Map chip. */
async function openTable(page) {
  if ((await page.locator(".table-view").count()) === 0) await page.getByRole("button", { name: "Map", exact: true }).click();
  await page.locator(".table-view").waitFor();
}
/** Back to the sheet from the table view, by the sheet's own tabs on a phone. */
async function openSheet(page) {
  if ((await page.locator(".table-view").count()) === 0) return;
  await page.getByRole("navigation", { name: "Sheet sections" }).getByRole("button", { name: "Actions" }).click();
  await page.locator(".table-view").waitFor({ state: "detached" });
}

async function joinGame(page, inviteUrl, playerName) {
  await page.goto(inviteUrl);
  await page.getByLabel("Your name at the table").fill(playerName);
  await page.getByRole("button", { name: "Join the game" }).click();
}

const dm = await device("DM", { width: 1366, height: 900 });
const alice = await device("Alice", { width: 390, height: 844 });
const bob = await device("Bob", { width: 390, height: 844 });

try {
  // ----- The DM creates a campaign and starts hosting -----
  await dm.page.goto(`${base}studio.html?relay=${encodeURIComponent(relayUrl)}`);
  await dm.page.getByLabel("Campaign name").fill("The Sunken Bell");
  await dm.page.getByRole("button", { name: "Create campaign" }).click();
  await dm.page.getByRole("heading", { name: "The Sunken Bell" }).waitFor();
  const inviteInput = dm.page.getByRole("textbox", { name: "Invite link" });
  await inviteInput.waitFor();
  const invite = await inviteInput.inputValue();
  check(/#\/join\/[\w-]+$/.test(invite), "the DM gets an invite link");
  check((await dm.page.getByRole("img", { name: "QR code of the invite link" }).locator("svg").count()) === 1, "with a QR code");
  await shot(dm.page, "dm-hosting");

  // ----- Alice joins with Wren -----
  await bringCharacter(alice.page, "wren.mimicbox-character");
  await joinGame(alice.page, invite, "Alice");
  await alice.page.getByRole("heading", { name: "Wren Ashdown" }).waitFor();
  await eventually(async () => /At The Sunken Bell/.test(await alice.page.locator(".sheet-top").innerText()), "Alice's sheet connects to the DM");
  await eventually(async () => /Wren Ashdown/.test(await text(dm.page)) && /Played by Alice/.test(await text(dm.page)), "the DM sees Wren, played by Alice");
  await playTab(dm.page, "Party");
  check(/11\s*\/\s*12/.test(await dm.page.locator(".member", { hasText: "Wren Ashdown" }).innerText()), "with her hit points (11 of 12)");

  // ----- A session starts: from here on, what the party sees is logged -----
  await dmTo(dm.page, "play", "Session");
  await dm.page.getByRole("button", { name: "Start session 1" }).click();
  await dm.page.getByRole("button", { name: "End session" }).waitFor();
  await playTab(dm.page, "Session");
  check(/Session 1 started/.test(await dm.page.getByRole("list", { name: "Session log" }).innerText()), "the DM starts session 1 and its log begins");

  // Damage on Alice's sheet reaches the DM.
  await alice.page.locator(".hp-vital").click();
  await alice.page.getByLabel("Amount").fill("5");
  await alice.page.getByRole("button", { name: "Take damage" }).click();
  await alice.page.keyboard.press("Escape");
  await playTab(dm.page, "Party");
  await eventually(async () => /6\s*\/\s*12/.test(await dm.page.locator(".member", { hasText: "Wren Ashdown" }).innerText()), "damage on Alice's sheet shows on the DM's page");

  // A roll on Alice's sheet reaches the DM's log.
  await alice.page.getByRole("button", { name: "Skills" }).click();
  await alice.page.locator(".roll-row", { hasText: /^Athletics/ }).click();
  await alice.page.locator(".roll-result .total").waitFor();
  const aliceRoll = await alice.page.locator(".roll-result .total").innerText();
  await alice.page.keyboard.press("Escape");
  await dmTo(dm.page, "play", "Chat");
  await playTab(dm.page, "Chat");
  await eventually(async () => (await dm.page.getByRole("list", { name: "Chat and rolls" }).innerText()).includes("Wren Ashdown (Alice): Athletics"), `Alice's Athletics roll (${aliceRoll}) appears in the DM's log`);

  // ----- Secret and public DM rolls -----
  await dm.page.getByLabel("For", { exact: true }).fill("Ambush");
  await dm.page.getByRole("button", { name: "Roll in secret" }).click();
  // The DM's rolls tumble as 3D dice too; the roll is in the log already, and a tap clears the dice.
  await dm.page.locator(".dice-tumble canvas").waitFor({ state: "visible" });
  check(/Ambush/.test(await dm.page.getByRole("list", { name: "Rolls" }).innerText()), "the DM's roll tumbles as 3D dice, already in the log");
  await dm.page.locator(".dice-tumble").dispatchEvent("pointerdown");
  await dm.page.locator(".dice-tumble").waitFor({ state: "detached", timeout: 1000 });
  await dm.page.getByLabel("For", { exact: true }).fill("Ogre club");
  await dm.page.getByLabel("Dice").fill("2d8+4");
  await dm.page.getByRole("button", { name: "Roll for the table" }).click();
  await playTab(dm.page, "Chat");
  check(/Ambush\s*Only you/.test(await dm.page.getByRole("list", { name: "Chat and rolls" }).innerText()), "the DM's secret roll is marked Only you");
  await alice.page.locator(".chip-table").click();
  await eventually(async () => /DM: Ogre club/.test(await alice.page.getByRole("list", { name: "Table rolls" }).innerText()), "Alice sees the DM's public roll");
  check(!/Ambush/.test(await alice.page.getByRole("dialog").innerText()), "Alice never receives the secret roll");
  await shot(alice.page, "alice-party");
  await alice.page.keyboard.press("Escape");

  // ----- A player's rolls: to the DM only, or just to themselves -----
  // Alice sets her rolls to go to the DM, for the secret Perception check the DM asked for.
  await alice.page.locator(".chip-table").click();
  const rollsGoTo = () => alice.page.getByRole("group", { name: "Rolls go to" });
  await rollsGoTo().getByRole("button", { name: "The DM" }).click();
  check((await rollsGoTo().getByRole("button", { name: "The DM" }).getAttribute("aria-pressed")) === "true", "Alice sets her rolls to go to the DM");
  await shot(alice.page, "alice-rolls-to-dm");
  await alice.page.keyboard.press("Escape");
  await alice.page.locator(".roll-row", { hasText: /^Perception/ }).click();
  await alice.page.locator(".roll-result .total").waitFor();
  check((await alice.page.locator(".roll-result .sent-to").innerText()) === "Sent to the DM only", "her Perception roll says it went to the DM only");
  await alice.page.keyboard.press("Escape");
  await playTab(dm.page, "Chat");
  await eventually(async () => /Wren Ashdown \(Alice\): Perception check\s*Sent privately/.test(await dm.page.getByRole("list", { name: "Chat and rolls" }).innerText()), "the DM sees it, marked as sent privately");
  await alice.page.locator(".chip-table").click();
  await alice.page.waitForTimeout(500);
  check(!/Perception/.test(await alice.page.getByRole("list", { name: "Table rolls" }).innerText()), "it isn't among the table's rolls");
  // Then just her: nothing is sent at all.
  await rollsGoTo().getByRole("button", { name: "Just me" }).click();
  await alice.page.keyboard.press("Escape");
  const dmRollsBefore = await dm.page.getByRole("list", { name: "Chat and rolls" }).locator("li").count();
  await alice.page.locator(".roll-row", { hasText: /^Insight/ }).click();
  await alice.page.locator(".roll-result .total").waitFor();
  check((await alice.page.locator(".roll-result .sent-to").innerText()) === "Just you: not sent", "her Insight roll says it wasn't sent");
  await alice.page.getByRole("dialog").getByRole("button", { name: "History" }).click();
  const history = await alice.page.getByRole("list", { name: "Your rolls" }).innerText();
  check(
    /Insight check[\s\S]*Just you: not sent/.test(history) && /Perception check[\s\S]*Sent to the DM only/.test(history) && /Athletics check[\s\S]*Sent to everyone/.test(history),
    "her own history says where each roll went",
  );
  await shot(alice.page, "alice-roll-history");
  await rollsGoTo().getByRole("button", { name: "Everyone" }).click();
  await alice.page.keyboard.press("Escape");
  await dm.page.waitForTimeout(1500);
  await playTab(dm.page, "Chat");
  check((await dm.page.getByRole("list", { name: "Chat and rolls" }).locator("li").count()) === dmRollsBefore && !/Insight/.test(await dm.page.getByRole("list", { name: "Chat and rolls" }).innerText()), "and the DM never receives the Insight roll");

  // ----- The table chat: the DM speaks as an NPC, Alice whispers to the DM and rolls with /r -----
  {
    const dmChat = dm.page.getByRole("region", { name: "Chat", exact: true });
    await dmChat.getByLabel("Speak as").fill("Harbour guard");
    await dmChat.getByLabel("Message").fill("Who goes there?");
    await dmChat.getByRole("button", { name: "Send" }).click();
    await openTable(alice.page);
    const aliceChat = alice.page.getByRole("region", { name: "Chat", exact: true });
    await eventually(async () => /Harbour guard: Who goes there\?/.test(await aliceChat.innerText()), "the DM speaks as the harbour guard and Alice reads it");
    check(!/\(DM\)/.test(await aliceChat.innerText()), "without learning who is behind the voice");
    await aliceChat.getByLabel("To").selectOption({ label: "The DM only" });
    await aliceChat.getByLabel("Message").fill("I pocket the ring");
    await aliceChat.getByRole("button", { name: "Send" }).click();
    await eventually(async () => /To [^:]+: Wren Ashdown: I pocket the ring/.test(await dmChat.innerText()), "Alice whispers to the DM, and the DM's chat marks it a whisper");
    await aliceChat.getByLabel("To").selectOption({ label: "Everyone" });
    await aliceChat.getByLabel("Message").fill("/r 1d20+2 Luck");
    await aliceChat.getByRole("button", { name: "Send" }).click();
    await eventually(async () => /Wren Ashdown \(Alice\): Luck/.test(await dm.page.getByRole("list", { name: "Chat and rolls" }).innerText()), "Alice rolls with /r and the roll joins the DM's chat");
    await aliceChat.getByLabel("Message").fill("/dance");
    await aliceChat.getByRole("button", { name: "Send" }).click();
    check(/There's no \/dance command/.test(await aliceChat.innerText()), "a command that doesn't exist says what to use instead");
    await aliceChat.getByLabel("Message").fill("");
    // A macro: two lines with one tap.
    await dmChat.getByRole("button", { name: "New macro" }).click();
    const macroForm = dmChat.getByRole("form", { name: "Macro" });
    await macroForm.getByLabel("Macro name").fill("Bell");
    await macroForm.getByLabel("Lines to run, one per line").fill("/desc A bell tolls out on the water.\n/gr 1d20 Who hears it");
    await macroForm.getByRole("button", { name: "Save macro" }).click();
    await dmChat.getByRole("group", { name: "Macros" }).getByRole("button", { name: "Bell" }).click();
    await eventually(async () => /A bell tolls out on the water\./.test(await aliceChat.innerText()), "the DM's macro narrates to Alice with one tap");
    await eventually(async () => /DM: Who hears it\s*Only you/.test(await dmChat.innerText()), "and rolls its secret check on the DM's side");
    check(!/Who hears it/.test(await aliceChat.innerText()), "which Alice never sees");
    // A deck: drawn into the chat, nothing twice until shuffled.
    const tablesBox = dm.page.getByRole("region", { name: "Random tables" });
    await tablesBox.getByRole("button", { name: "New random table" }).click();
    const tableForm = tablesBox.getByRole("form", { name: "Random table" });
    await tableForm.getByLabel("Table name").fill("Omens");
    await tableForm.getByLabel(/Entries, one per line/).fill("A black cat\nA falling star");
    await tableForm.getByRole("checkbox", { name: /Draw like cards/ }).check();
    await tableForm.getByRole("button", { name: "Save table" }).click();
    await tablesBox.getByRole("button", { name: "Draw from Omens", exact: true }).click();
    await eventually(async () => /Omens: (A black cat|A falling star)/.test(await aliceChat.innerText()), "the DM draws from a deck and the card reaches Alice's chat");
    await tablesBox.getByRole("button", { name: "Draw from Omens", exact: true }).click();
    await eventually(async () => /Omens: A black cat[\s\S]*Omens: A falling star|Omens: A falling star[\s\S]*Omens: A black cat/.test(await aliceChat.innerText()), "and the next draw is the other card");
    check(await tablesBox.getByRole("button", { name: "Draw from Omens", exact: true }).isDisabled(), "with the deck empty until it's shuffled");
    // The X-card: the DM is told someone tapped it, never who.
    await alice.page.getByRole("region", { name: "Safety" }).getByRole("button", { name: "Tap the X-card" }).click();
    const alert = dm.page.getByRole("alert").filter({ hasText: "Someone tapped the X-card." });
    await eventually(async () => (await alert.count()) === 1, "Alice taps the X-card and the DM is told someone did");
    check(!/Wren|Alice/.test(await alert.innerText()), "never who");
    await alert.getByRole("button", { name: "Done" }).click();
    // The game clock: the DM moves time on and shows it; Alice sees the time.
    await playTab(dm.page, "Session");
    const clockBox = dm.page.getByRole("region", { name: "Game clock" });
    await clockBox.getByRole("button", { name: "+1 hour" }).click();
    check(/Day 1, 9:00 am \(morning\)/.test(await clockBox.innerText()), "the DM moves the clock on an hour");
    check(!/Day 1/.test(await alice.page.locator("body").innerText()), "which players don't see until it's shown");
    await clockBox.getByRole("checkbox", { name: "Players see the time" }).check();
    await eventually(async () => /Day 1, 9:00 am \(morning\)/.test(await alice.page.locator("body").innerText()), "the DM shows the clock and Alice sees the time");
    await clockBox.getByRole("button", { name: "Next morning (7 am)" }).click();
    await eventually(async () => /Day 2, 7:00 am \(morning\)/.test(await alice.page.locator("body").innerText()), "and the next morning reaches her too");
    await playTab(dm.page, "Chat");
    await shot(dm.page, "dm-chat");
    await shot(alice.page, "alice-chat");
    await openSheet(alice.page);
  }

  // ----- The table display -----
  const [display] = await Promise.all([dm.page.waitForEvent("popup"), dm.page.getByRole("button", { name: "Open table display" }).click()]);
  display.on("pageerror", (e) => errors.push(`Display: ${e.message}`));
  await display.setViewportSize({ width: 1280, height: 720 });
  await display.getByRole("heading", { name: "Wren Ashdown" }).waitFor();
  const shown = await display.locator("main").innerText();
  check(/HP 6\/12/.test(shown) && /Ogre club/.test(shown), "the display shows the party and public rolls");
  check(!/Ambush/.test(shown), "the display never receives the secret roll");
  check(!/Perception|Insight/.test(shown), "nor Alice's roll for the DM, or the one she kept to herself");
  await shot(display, "display");

  // ----- Handouts: written in private, shown when the DM chooses -----
  await dmTo(dm.page, "handouts");
  const writeHandout = async (title, body, picture) => {
    await dm.page.getByRole("button", { name: "Write a handout" }).click();
    await dm.page.getByLabel("Title").fill(title);
    await dm.page.getByLabel("Text").fill(body);
    if (picture) {
      await dm.page.getByLabel("Handout picture").setInputFiles(join(FIXTURES, picture));
      await dm.page.getByRole("button", { name: "Replace picture" }).waitFor();
    }
    await dm.page.getByRole("button", { name: "Save handout" }).click();
  };
  await writeHandout("The ferryman's letter", "Meet me at the **Sunken Bell** at midnight.", "docks.png");
  await writeHandout("Villain's plan", "Flood the lower city.", "docks.png");
  await alice.page.waitForTimeout(1000);
  await alice.page.locator(".chip-table").click();
  check(!/ferryman|Villain/.test(await alice.page.getByRole("dialog").innerText()), "saved handouts stay with the DM");
  await alice.page.keyboard.press("Escape");
  await dm.page.getByRole("article", { name: "The ferryman's letter" }).getByRole("button", { name: "Show to the party" }).click();
  await eventually(async () => (await alice.page.getByText("New handout: The ferryman's letter").count()) > 0, "Alice is told about the new handout");
  await alice.page.locator(".chip-table").click();
  const drawer = await alice.page.getByRole("dialog").innerText();
  check(/The ferryman's letter/.test(drawer) && !/Villain's plan/.test(drawer), "Alice gets the shown handout and not the hidden one");
  await alice.page.getByRole("dialog").getByText("The ferryman's letter").click();
  check(/Meet me at the Sunken Bell at midnight/.test(await alice.page.getByRole("dialog").innerText()), "and can read it");
  await eventually(
    async () => alice.page.getByRole("dialog").locator("img.handout-image").evaluateAll((imgs) => imgs.length === 1 && imgs[0].complete && imgs[0].naturalWidth > 0),
    "with its picture, and only that one picture",
  );
  await shot(alice.page, "alice-handout");
  await alice.page.keyboard.press("Escape");
  await eventually(async () => /Meet me at the Sunken Bell/.test(await display.locator("main").innerText()), "the display shows the handout");
  check(!/Flood the lower city/.test(await display.locator("main").innerText()), "but never the hidden one");
  await eventually(async () => display.locator(".display-handout img.handout-image").evaluateAll((imgs) => imgs.length === 1 && imgs[0].naturalWidth > 0), "the display shows its picture too");
  await shot(display, "display-handout");
  // A bright room: the DM picks the light theme and the display opened from the studio follows.
  await dmTo(dm.page, "campaign");
  await dm.page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Light" }).click();
  await eventually(async () => (await display.evaluate(() => document.documentElement.dataset.theme)) === "light", "the DM switches to the light theme and the table display follows");
  await shot(display, "display-light");
  await dm.page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" }).click();
  await eventually(async () => (await display.evaluate(() => document.documentElement.dataset.theme)) === "dark", "and back to dark");
  await dmTo(dm.page, "handouts");
  await dm.page.getByRole("article", { name: "The ferryman's letter" }).getByRole("button", { name: "Hide again" }).click();
  await eventually(async () => !/ferryman/.test(await display.locator("main").innerText()), "hiding it again takes it off the display");

  // ----- A PDF handout: the DM's computer turns its pages into pictures, and players get only the pictures -----
  await dm.page.getByRole("button", { name: "Write a handout" }).click();
  await dm.page.getByLabel("Title").fill("The tide table");
  await dm.page.getByLabel("Handout picture or PDF").setInputFiles(join(FIXTURES, "letter.pdf"));
  await dm.page.getByRole("button", { name: "Replace PDF" }).waitFor({ timeout: 30000 });
  check(/Page 1 of 3/.test(await dm.page.locator("form.handout-card").innerText()), "the DM attaches a three-page PDF and the studio turns it into pages");
  await dm.page.getByRole("button", { name: "Save handout" }).click();
  await alice.page.waitForTimeout(800);
  check((await alice.page.getByText("The tide table").count()) === 0, "a saved PDF handout stays with the DM");
  await dm.page.getByRole("article", { name: "The tide table" }).getByRole("button", { name: "Show to the party" }).click();
  await eventually(async () => (await alice.page.getByText("New handout: The tide table").count()) > 0, "the DM shows it and Alice is told");
  await alice.page.locator(".chip-table").click();
  await alice.page.getByRole("dialog").getByText("The tide table").click();
  const alicePages = alice.page.getByRole("list", { name: "The tide table, 3 pages" });
  await eventually(
    async () => alicePages.locator("img.handout-image").evaluateAll((imgs) => imgs.length === 3 && imgs.every((i, n) => i.complete && i.naturalWidth > 0 && i.alt === `The tide table, page ${n + 1}`)),
    "Alice sees its three pages, in order",
  );
  check(/Page 1 of 3[\s\S]*Page 2 of 3[\s\S]*Page 3 of 3/.test(await alicePages.innerText()), "each numbered");
  check(
    await alicePages.locator("img.handout-image").evaluateAll((imgs) => imgs.every((i) => i.src.startsWith("data:image/jpeg;base64,") && Math.max(i.naturalWidth, i.naturalHeight) <= 1600)),
    "as pictures no larger than handout pictures, never the PDF",
  );
  await shot(alice.page, "alice-pdf-handout");
  const pdfCodeOnPhone = await alice.page.evaluate(async () => {
    const pdfCode = (url) => /pdfjsReader|pdf\.worker|\/pdfjs\//.test(url);
    let n = performance.getEntriesByType("resource").filter((e) => pdfCode(e.name)).length;
    for (const key of await caches.keys()) n += (await (await caches.open(key)).keys()).filter((r) => pdfCode(r.url)).length;
    return n;
  });
  check(pdfCodeOnPhone === 0, "and her phone never downloads or keeps the PDF reader: it's the DM's");
  await alice.page.keyboard.press("Escape");
  await eventually(
    async () => /The tide table[\s\S]*Page 1 of 3/.test(await display.locator("main").innerText()) && display.locator(".display-handout img.handout-image").evaluateAll((imgs) => imgs.length === 1 && imgs[0].naturalWidth > 0),
    "the display shows its first page",
  );
  await shot(display, "display-pdf-handout");
  await dm.page.getByRole("article", { name: "The tide table" }).getByRole("button", { name: "Hide again" }).click();
  await eventually(async () => !/tide table/.test(await display.locator("main").innerText()), "hiding it again takes its pages off the display");

  // ----- Combat: initiative from the sheet, hidden creatures, turns -----
  await dmTo(dm.page, "play", "Fight");
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "Start combat" }).click();
  await alice.page.getByRole("button", { name: "Roll initiative" }).waitFor({ timeout: 20000 });
  check(true, "Alice is asked to roll initiative");
  await alice.page.getByRole("button", { name: "Roll initiative" }).click();
  await alice.page.locator(".roll-result .total").waitFor();
  const aliceInit = Number(await alice.page.locator(".roll-result .total").innerText());
  await alice.page.keyboard.press("Escape");
  await eventually(async () => (await dm.page.getByLabel("Wren Ashdown initiative").inputValue()) === String(aliceInit), `Alice's initiative (${aliceInit}) lands in the DM's order`);
  const addCreature = async (name, bonus, hp, hiddenCreature) => {
    await dm.page.getByLabel("Creature").fill(name);
    await dm.page.getByLabel("Init bonus").fill(String(bonus));
    await dm.page.getByLabel("HP", { exact: true }).fill(String(hp));
    if (hiddenCreature) await dm.page.getByRole("checkbox", { name: "Hidden" }).check();
    await dm.page.getByRole("button", { name: "Add and roll" }).click();
    if (hiddenCreature) await dm.page.getByRole("checkbox", { name: "Hidden" }).uncheck();
  };
  await addCreature("Ogre", -1, 59, false);
  await addCreature("Shadow assassin", 30, 30, true);
  // Monsters from the SRD bestiary: two goblins, numbered, with rolled initiative and their stat block's HP.
  await dm.page.locator("summary", { hasText: "Add monsters" }).click();
  await dm.page.getByLabel("Search the bestiary").fill("goblin war");
  await dm.page.getByLabel("How many").fill("2");
  await dm.page.getByRole("button", { name: "Add 2 Goblin Warrior" }).click();
  await eventually(async () => (await dm.page.getByLabel("Goblin Warrior 2 hit points").count()) === 1, "the DM adds two Goblin Warriors from the bestiary");
  check(
    (await dm.page.getByLabel("Goblin Warrior 1 hit points").inputValue()) === "10" && (await dm.page.getByLabel("Goblin Warrior 2 initiative").inputValue()) !== "",
    "numbered, at the stat block's 10 hit points, with initiative rolled",
  );
  await dm.page.getByRole("button", { name: "Stat block for Goblin Warrior 1" }).click();
  const statBlock = dm.page.getByRole("article", { name: "Goblin Warrior stat block" });
  await statBlock.getByRole("button", { name: /^Roll Scimitar attack/ }).click();
  await dm.page.locator(".dice-tumble canvas").waitFor({ state: "visible" });
  check(true, "the stat block's attack tumbles as 3D dice too");
  await eventually(async () => /Scimitar attack/.test(await dm.page.locator(".latest-roll").innerText()), "the attack shows at the foot of the Fight tab");
  await shot(dm.page, "dm-stat-block");
  // The roll tumbles as 3D dice; a tap clears them, then Escape closes the stat block.
  if (await dm.page.locator(".dice-tumble").count()) {
    await dm.page.locator(".dice-tumble").dispatchEvent("pointerdown");
    await dm.page.locator(".dice-tumble").waitFor({ state: "detached" });
  }
  await dm.page.keyboard.press("Escape");
  await playTab(dm.page, "Chat");
  await eventually(async () => /Scimitar attack/.test(await dm.page.getByRole("list", { name: "Chat and rolls" }).innerText()), "tapping the Scimitar's +4 rolls the attack into the DM's log");
  await playTab(dm.page, "Fight");
  await alice.page.waitForTimeout(800);
  check(!/Scimitar/.test(await alice.page.locator("body").innerText()), "in secret: Alice never sees it");
  const bestiaryOnPhone = await alice.page.evaluate(async () => {
    let n = 0;
    for (const key of await caches.keys()) n += (await (await caches.open(key)).keys()).filter((r) => r.url.includes("/monsters-")).length;
    return n;
  });
  check(bestiaryOnPhone === 0, "and her phone never downloads the bestiary for offline use: it's the DM's");
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "First turn" }).click();
  await eventually(async () => /Round 1\./.test(await alice.page.locator(".combat-banner").innerText()), "the fight starts on Alice's sheet");
  check(!/assassin/i.test(await alice.page.locator(".combat-banner").innerText()), "the hidden assassin's turn shows no name to Alice");
  await eventually(async () => /Round 1/.test(await display.locator("main").innerText()), "the display shows the initiative order");
  check(!/assassin/i.test(await display.locator("main").innerText()) && !/59/.test(await display.locator("main").innerText()), "without the hidden assassin or creature hit points");
  for (let i = 0; i < 6 && !/Your turn/.test(await alice.page.locator(".combat-banner").innerText()); i++) {
    await playTab(dm.page, "Fight");
    await dm.page.getByRole("button", { name: "Next turn" }).click();
    await alice.page.waitForTimeout(800);
  }
  check(/Your turn\. Round 1\./.test(await alice.page.locator(".combat-banner").innerText()), "Alice's sheet tells her when it's her turn");
  await shot(alice.page, "alice-your-turn");
  // Conditions on a creature: the DM knocks the Ogre prone for 1 round. Players and the display see "Prone", not
  // how long it lasts; it ends as the Ogre's own turn ends.
  const dmOrder = dm.page.getByRole("list", { name: "Initiative order" });
  const dmOgre = dmOrder.getByRole("listitem").filter({ hasText: "Ogre" });
  await dmOgre.locator("summary", { hasText: "Conditions" }).click();
  await dmOgre.getByLabel("Rounds a new condition lasts on Ogre, empty until removed").fill("1");
  await dmOgre.getByRole("group", { name: "Add a condition to Ogre" }).getByRole("button", { name: "Prone" }).click();
  await eventually(async () => /Prone, 1 round left/.test(await dmOgre.locator("summary").innerText()), "the DM marks the Ogre prone for 1 round, and its row says so");
  await openTable(alice.page);
  const aliceOgre = alice.page.locator(".table-view").getByRole("list", { name: "Initiative order" }).getByRole("listitem").filter({ hasText: "Ogre" });
  await eventually(async () => /Prone/.test(await aliceOgre.innerText()), "Alice sees the Ogre is prone in her turn order");
  check(!/round/i.test(await aliceOgre.innerText()), "but not how long it lasts: that stays with the DM");
  await eventually(async () => /Ogre\s*Prone/.test(await display.locator(".display-combat").innerText()), "the display shows it in the turn order too");
  await shot(dm.page, "dm-combat");
  await shot(display, "display-combat");
  await shot(alice.page, "alice-creature-condition");
  const dmActing = async () => ((await dmOrder.locator('li[aria-current="true"]').count()) ? dmOrder.locator('li[aria-current="true"]').innerText() : "");
  for (let i = 0; i < 8 && !/Ogre/.test(await dmActing()); i++) {
    await playTab(dm.page, "Fight");
    await dm.page.getByRole("button", { name: "Next turn" }).click();
    await dm.page.waitForTimeout(300);
  }
  check(/Ogre/.test(await dmActing()) && /Prone/.test(await aliceOgre.innerText()), "on the Ogre's own turn it is still prone");
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "Next turn" }).click();
  await eventually(async () => !/Prone/.test(await aliceOgre.innerText()), "when the Ogre's turn ends, Prone runs out and leaves Alice's turn order");
  await eventually(async () => (await dmOgre.locator("summary").innerText()).trim() === "Conditions", "and the DM's row");
  await eventually(async () => !/Prone/.test(await display.locator(".display-combat").innerText()), "and the display");
  await openSheet(alice.page);
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("region", { name: "Combat" }).getByRole("button", { name: "End combat" }).click();
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "End combat" }).first().click();
  await eventually(async () => (await alice.page.locator(".combat-banner").count()) === 0, "ending combat clears it from Alice's sheet");

  // ----- Maps: fog of war, tokens, the display -----
  await dmTo(dm.page, "maps");
  const mapChooser = dm.page.waitForEvent("filechooser");
  await dm.page.getByRole("button", { name: "Add a map" }).click();
  await (await mapChooser).setFiles(join(FIXTURES, "docks.png"));
  await dm.page.getByRole("button", { name: /^docks/ }).waitFor({ timeout: 20000 });
  // Line the grid up with the 100-pixel squares drawn on this map.
  await dm.page.getByText("Grid", { exact: true }).click();
  await dm.page.getByLabel("Square size (px)").fill("100");
  await dm.page.getByRole("button", { name: "Apply grid" }).click();
  await dm.page.getByLabel("Creature token").fill("Spy");
  await dm.page.getByRole("checkbox", { name: "Hidden" }).last().check();
  await dm.page.getByRole("button", { name: "Add token" }).click();
  // Reveal the top-left two squares by dragging across them.
  await dm.page.getByRole("button", { name: "Reveal squares" }).click();
  const dmSurface = dm.page.getByRole("group", { name: "docks, as you see it" }).locator(".map-surface");
  const box = await dmSurface.boundingBox();
  const k = box.width / 1100;
  await dm.page.mouse.move(box.x + 50 * k, box.y + 50 * k);
  await dm.page.mouse.down();
  await dm.page.mouse.move(box.x + 150 * k, box.y + 50 * k, { steps: 5 });
  await dm.page.mouse.up();
  check(/2 of 66 squares revealed/.test(await text(dm.page)), "the DM reveals two squares by dragging");
  await dm.page.getByRole("button", { name: "Show this map to players" }).click();
  await shot(dm.page, "dm-map");

  await openTable(alice.page);
  const aliceMap = alice.page.getByRole("group", { name: "docks, the parts you can see" });
  await eventually(async () => (await aliceMap.locator(".map-surface > img").count()) === 1, "Alice receives only the one tile with revealed squares");
  const pixel = async (x, y) =>
    aliceMap.locator(".map-surface > img").evaluate(
      (img, [px, py]) => {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        return [...ctx.getImageData(px, py, 1, 1).data.slice(0, 3)];
      },
      [x, y],
    );
  await alice.page.waitForTimeout(500);
  const secret = await pixel(350, 330);
  const open = await pixel(50, 50);
  check(secret[0] < 60 && secret[1] < 60, `the fogged square's pixels are painted over before they reach Alice (got rgb ${secret.join(",")})`);
  check(open[0] > 120, `the revealed square shows the map (rgb ${open.join(",")})`);
  check((await aliceMap.getByRole("button", { name: /Spy/ }).count()) === 0, "the hidden Spy token never reaches Alice");
  // Alice moves her token one square right.
  const token = aliceMap.getByRole("button", { name: "Wren Ashdown" });
  const tb = await token.boundingBox();
  const ak = (await aliceMap.locator(".map-surface").boundingBox()).width / 1100;
  await alice.page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await alice.page.mouse.down();
  await alice.page.mouse.move(tb.x + tb.width / 2 + 100 * ak, tb.y + tb.height / 2, { steps: 5 });
  await alice.page.mouse.up();
  await shot(alice.page, "alice-map");
  const dmToken = dm.page.getByRole("group", { name: "docks, as you see it" }).getByRole("button", { name: "Wren Ashdown" });
  await eventually(async () => {
    const b = await dmToken.boundingBox();
    return b.x - box.x > 100 * k;
  }, "Alice's move shows on the DM's map");
  // The DM hands Alice a familiar standing in the fog: she sees it and moves it like her own token.
  await dm.page.getByLabel("Creature token").fill("Owl");
  await dm.page.getByRole("checkbox", { name: "Hidden" }).last().uncheck();
  await dm.page.getByRole("button", { name: "Add token" }).click();
  await dm.page.getByLabel("Who moves Owl").selectOption({ label: "Alice" });
  const aliceOwl = aliceMap.getByRole("button", { name: "Owl" });
  await eventually(async () => (await aliceOwl.count()) === 1, "Alice sees the owl the DM handed her, though it stands in the fog");
  await aliceOwl.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }));
  const dmOwl = dm.page.getByRole("group", { name: "docks, as you see it" }).getByRole("button", { name: "Owl" });
  const owlStart = (await dmOwl.boundingBox()).x;
  const ob = await aliceOwl.boundingBox();
  await alice.page.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2);
  await alice.page.mouse.down();
  await alice.page.mouse.move(ob.x + ob.width / 2 - 100 * ak, ob.y + ob.height / 2, { steps: 5 });
  await alice.page.mouse.up();
  await eventually(async () => (await dmOwl.boundingBox()).x < owlStart - 50 * k, "Alice's move of the owl shows on the DM's map");
  check((await dm.page.getByRole("list", { name: "Tokens" }).getByText(/Owl, moved by Alice/).count()) > 0, "the DM's token list says who moves the owl");
  await dm.page.getByRole("button", { name: "Remove Owl" }).click();
  await eventually(async () => (await aliceOwl.count()) === 0, "the owl leaves Alice's map when the DM removes it");
  // Alice measures three squares across.
  await alice.page.getByRole("button", { name: "Measure" }).click();
  const as = await aliceMap.locator(".map-surface").boundingBox();
  await alice.page.mouse.move(as.x + 50 * ak, as.y + 50 * ak);
  await alice.page.mouse.down();
  await alice.page.mouse.move(as.x + 350 * ak, as.y + 150 * ak, { steps: 6 });
  await alice.page.mouse.up();
  check((await alice.page.getByRole("status").filter({ hasText: "ft" }).innerText()) === "15 ft", "measuring three squares across and one down reads 15 ft");
  // Area templates: Alice places a 15-foot cone, and the DM and the display see it. It covers the square where the
  // hidden Spy stands: the DM's list names it, Alice's doesn't.
  await alice.page.getByRole("button", { name: "Templates", exact: true }).click();
  await alice.page.getByLabel("Shape").selectOption("cone");
  await alice.page.getByLabel("Length (ft)").fill("15");
  const ts = await aliceMap.locator(".map-surface").boundingBox();
  await alice.page.mouse.move(ts.x + 300 * ak, ts.y + 350 * ak); // the middle of a square's left edge
  await alice.page.mouse.down();
  await alice.page.mouse.move(ts.x + 650 * ak, ts.y + 352 * ak, { steps: 6 });
  check((await alice.page.getByRole("status").filter({ hasText: "cone" }).innerText()) === "15 ft cone", "dragging shows the cone being placed");
  await alice.page.mouse.up();
  const coneLabel = "Template: Wren Ashdown: 15 ft cone";
  await eventually(async () => (await aliceMap.getByLabel(coneLabel).count()) === 1 && (await aliceMap.locator(".template").count()) === 1, "Alice places a 15-foot cone, labelled with her character's name");
  const aliceRow = alice.page.getByRole("list", { name: "Templates on the map" });
  check(/Wren Ashdown: 15 ft cone/.test(await aliceRow.innerText()) && !/Spy/.test(await aliceRow.innerText()), "her list shows it, without the hidden Spy under it");
  await shot(alice.page, "alice-template");
  const dmTemplateMap = dm.page.getByRole("group", { name: "docks, as you see it" });
  await eventually(async () => (await dmTemplateMap.getByLabel(coneLabel).count()) === 1 && (await dmTemplateMap.locator(".template").count()) === 1, "the DM sees Alice's cone");
  await eventually(async () => (await display.locator(".display-map").getByLabel(coneLabel).count()) === 1 && (await display.locator(".display-map .template").count()) === 1, "and so does the table display");
  await shot(display, "display-template");
  await dm.page.getByRole("button", { name: "Templates", exact: true }).click();
  check(/Wren Ashdown: 15 ft cone\s*Covers: Spy/.test(await dm.page.getByRole("list", { name: "Templates on the map" }).innerText()), "the DM's list says the cone covers the hidden Spy");
  await shot(dm.page, "dm-template");
  await dm.page.getByRole("button", { name: "Clear templates" }).click();
  await eventually(async () => (await aliceMap.locator(".template").count()) === 0 && (await display.locator(".display-map .template").count()) === 0 && (await dmTemplateMap.locator(".template").count()) === 0, "the DM clears templates, and the cone leaves every map");
  await dm.page.getByRole("button", { name: "Reveal squares" }).click();
  await alice.page.getByRole("button", { name: "Move my token" }).click();
  await openSheet(alice.page);
  await eventually(async () => (await display.locator(".display-map .map-surface > img").count()) === 1, "the display shows the revealed part of the map");
  check((await display.getByRole("button", { name: /Spy/ }).count()) === 0, "without the hidden Spy");
  await shot(display, "display-map");

  // Walls and a door: exploring reveals what Wren can see, and the door holds back the rest until it opens.
  // The help text changes with the tool, which can move the map: measure it again before each action.
  const at = async (px, py) => {
    await dm.page.getByRole("group", { name: "docks, as you see it" }).scrollIntoViewIfNeeded();
    const b = await dmSurface.boundingBox();
    const kk = b.width / 1100;
    return [b.x + px * kk, b.y + py * kk];
  };
  const drag = async (from, to) => {
    await dm.page.mouse.move(...(await at(...from)));
    await dm.page.mouse.down();
    await dm.page.mouse.move(...(await at(...to)), { steps: 8 });
    await dm.page.mouse.up();
  };

  // ----- Drawing, notes and pings on the map in play -----
  await dm.page.getByRole("button", { name: "Draw", exact: true }).click();
  await drag([200, 200], [500, 300]);
  await openTable(alice.page);
  await eventually(async () => (await aliceMap.locator(".map-overlay .drawing").count()) === 1, "the DM draws a line and Alice sees it");
  await eventually(async () => (await display.locator(".display-map .drawing").count()) === 1, "so does the table display");
  await dm.page.getByRole("button", { name: "Notes", exact: true }).click();
  await dm.page.getByRole("button", { name: "Only you" }).click();
  await dm.page.getByRole("textbox", { name: "Note" }).fill("Smugglers' stash");
  await dm.page.mouse.click(...(await at(400, 400)));
  const dmDrawMap = dm.page.getByRole("group", { name: "docks, as you see it" });
  await eventually(async () => (await dmDrawMap.getByLabel(/^Note by .*: Smugglers' stash \(only you\)$/).count()) === 1, "the DM puts a note on the map only they see");
  await alice.page.waitForTimeout(1200);
  check(!/Smugglers/.test(await alice.page.locator("body").innerText()), "and it never reaches Alice");
  await alice.page.getByRole("button", { name: "Draw", exact: true }).click();
  {
    const b = await aliceMap.locator(".map-surface").boundingBox();
    const k = b.width / 1100;
    await alice.page.mouse.move(b.x + 100 * k, b.y + 100 * k);
    await alice.page.mouse.down();
    await alice.page.mouse.move(b.x + 300 * k, b.y + 150 * k, { steps: 10 });
    await alice.page.mouse.up();
    await eventually(async () => (await dmDrawMap.locator(".map-overlay .drawing").count()) === 2, "Alice draws a line and the DM sees it");
    await alice.page.getByRole("button", { name: "Ping", exact: true }).click();
    await alice.page.mouse.click(b.x + 600 * k, b.y + 300 * k);
  }
  await eventually(async () => /Wren Ashdown/.test(await dmDrawMap.locator(".map-ping").innerText()), "Alice pings the map and the DM sees where, with her character's name");
  await alice.page.getByRole("button", { name: "Draw", exact: true }).click();
  await alice.page.getByRole("button", { name: "Clear mine" }).click();
  await eventually(async () => (await dmDrawMap.locator(".map-overlay .drawing").count()) === 1, "Clear mine takes off only Alice's line");
  await shot(dm.page, "dm-drawing");
  await dm.page.getByRole("button", { name: "Draw", exact: true }).click();
  await dm.page.getByRole("button", { name: "Clear all drawings" }).click();
  await eventually(async () => (await aliceMap.locator(".map-overlay .drawing").count()) === 0 && (await dmDrawMap.locator(".map-note").count()) === 0, "and the DM clears everything");
  await alice.page.getByRole("button", { name: "Move my token" }).click();
  await openSheet(alice.page);
  await dm.page.getByRole("button", { name: "Move tokens" }).click();

  // Pins on two layers: the DM's own, and the players' (shown on revealed squares only).
  await dm.page.getByRole("button", { name: "Pins", exact: true }).click();
  await dm.page.getByLabel("Pin text").fill("Trap: poison needle");
  await dm.page.mouse.click(...(await at(50, 50)));
  await dm.page.getByRole("button", { name: "Players too" }).click();
  await dm.page.getByLabel("Pin text").fill("Way out");
  await dm.page.mouse.click(...(await at(150, 50)));
  await dm.page.getByLabel("Pin text").fill("Boat");
  await dm.page.mouse.click(...(await at(850, 450))); // a square nobody has revealed
  const dmMapPins = dm.page.getByRole("group", { name: "docks, as you see it" }).locator(".pin");
  check((await dmMapPins.count()) === 3, "the DM places three pins: one only for themselves, two for players");
  await openTable(alice.page);
  await eventually(async () => (await aliceMap.getByLabel("Pin: Way out").count()) === 1, "Alice sees the players' pin on a revealed square");
  check((await aliceMap.locator(".pin").count()) === 1, "but not the DM's trap, or the pin on a square she can't see");
  const pinBox = await aliceMap.getByLabel("Pin: Way out").boundingBox();
  const mapBoxA = await aliceMap.boundingBox();
  check(pinBox.y >= mapBoxA.y && pinBox.y + pinBox.height <= mapBoxA.y + mapBoxA.height, "and the pin on the top row is drawn inside the map, not cut off");
  await eventually(async () => (await display.locator(".pin").count()) === 1, "the display shows the same one pin");
  await dm.page.getByRole("button", { name: "Your pins" }).click();
  check((await dmMapPins.count()) === 2, "the DM can hide their own pins from their view");
  await dm.page.getByRole("button", { name: "Your pins" }).click();
  await shot(dm.page, "dm-pins");
  await shot(alice.page, "alice-pins");

  // The table view uses the screen (docs/design.md): the map fills a phone in portrait; on its side the map fills
  // the screen and the side panel slides in over it; on a tablet the panel sits beside the map, folds away and is
  // remembered.
  const portraitBox = await alice.page.locator(".table-map .map-box").boundingBox();
  const portraitSurface = await alice.page.locator(".table-map .map-surface").boundingBox();
  check(portraitBox.width > 390 * 0.9 && portraitBox.height <= portraitSurface.height + 2, `in portrait the map takes the phone's width with no empty band below it (${Math.round(portraitBox.width)} by ${Math.round(portraitBox.height)} pixels)`);
  check(/Wren Ashdown/.test(await alice.page.locator(".table-below").innerText()), "and the party fills the space under the map");
  const sidePanel = alice.page.getByRole("complementary", { name: "Side panel" });
  for (const [width, height] of [
    [844, 390],
    [667, 375],
  ]) {
    const at = `${width}×${height}`;
    await alice.page.setViewportSize({ width, height });
    await alice.page.getByRole("button", { name: "Show the side panel" }).waitFor();
    check((await alice.page.getByRole("navigation", { name: "Sheet sections" }).count()) === 0 && (await sidePanel.count()) === 0, `${at}: on its side the map has the screen, the panel folded away`);
    const mapBox = await alice.page.locator(".table-map .map-box").boundingBox();
    check(mapBox.width > width * 0.95, `${at}: the map takes the whole width (${Math.round(mapBox.width)} of ${width} pixels)`);
    await alice.page.getByRole("button", { name: "Show the side panel" }).click();
    await sidePanel.waitFor();
    const panelBox = await sidePanel.boundingBox();
    const mapUnder = await alice.page.locator(".table-map .map-box").boundingBox();
    check(Math.round(panelBox.x + panelBox.width) >= width - 1 && Math.abs(mapUnder.width - mapBox.width) < 2, `${at}: the panel slides in over the map's right-hand edge, leaving the map its size`);
    check(/Wren Ashdown/.test(await sidePanel.innerText()), `${at}: and the party is in it`);
    await shot(alice.page, `alice-landscape-${width}`);
    await alice.page.getByRole("button", { name: "Hide the side panel" }).click();
    await sidePanel.waitFor({ state: "detached" });
  }
  check((await alice.page.evaluate(() => JSON.parse(localStorage.getItem("mimicbox:table-layout-sideways") ?? "{}").open)) === false, "on its side the folded panel is remembered on the device");
  await alice.page.setViewportSize({ width: 1180, height: 820 });
  await sidePanel.waitFor();
  const besideMap = await alice.page.locator(".table-map .map-box").boundingBox();
  const besidePanel = await sidePanel.boundingBox();
  check(besideMap.x + besideMap.width <= besidePanel.x + 1, "on a tablet the panel sits beside the map");
  await alice.page.getByRole("button", { name: "Hide the side panel" }).click();
  await sidePanel.waitFor({ state: "detached" });
  const foldedMap = await alice.page.locator(".table-map .map-box").boundingBox();
  check(foldedMap.width > 1180 * 0.9, `folding the panel gives the map the whole width (${Math.round(foldedMap.width)} of 1180 pixels)`);
  check((await alice.page.evaluate(() => JSON.parse(localStorage.getItem("mimicbox:table-layout") ?? "{}").open)) === false, "and the folded layout is remembered on the device");
  await alice.page.getByRole("button", { name: "Show the side panel" }).click();
  await alice.page.setViewportSize({ width: 390, height: 844 });
  await openSheet(alice.page);
  await dm.page.getByRole("button", { name: "Draw walls" }).click();
  await drag([450, 50], [450, 550]);
  await dm.page.getByRole("button", { name: "Doors", exact: true }).click();
  await dm.page.mouse.click(...(await at(450, 250)));
  await dm.page.getByRole("checkbox", { name: "Reveal as the party explores" }).check();
  await eventually(async () => /(\d+) of 66 squares revealed/.test(await text(dm.page)) && Number(/(\d+) of 66/.exec(await text(dm.page))[1]) >= 24, "exploring reveals the room Wren stands in");
  const beyond = Number(/(\d+) of 66/.exec(await text(dm.page))[1]);
  check(beyond <= 30, `but nothing past the wall (${beyond} of 66 squares)`);
  await shot(dm.page, "dm-walls");
  await dm.page.mouse.click(...(await at(450, 250))); // open the door
  await eventually(async () => Number(/(\d+) of 66/.exec(await text(dm.page))[1]) > beyond, "opening the door lets Wren see through it");
  await eventually(async () => (await display.locator(".display-map .map-surface > img").count()) > 2, "and the newly seen tiles reach the table display");

  // A door next to Wren (she stands at column 1, row 0): Alice opens it from her sheet.
  await openTable(alice.page);
  await aliceMap.locator(".map-surface").waitFor();
  const aliceDoorsBefore = await aliceMap.locator(".map-overlay .door").count();
  await dm.page.mouse.click(...(await at(250, 150)));
  const dmDoors = dm.page.getByRole("group", { name: "docks, as you see it" }).locator(".map-overlay .door.open");
  const openBefore = await dmDoors.count();
  // Wait for this new door to reach Alice's map, not one she could already see.
  await eventually(async () => (await aliceMap.locator(".map-overlay .door").count()) > aliceDoorsBefore, "Alice sees the door next to her");
  const ab = await aliceMap.locator(".map-surface").boundingBox();
  const ak2 = ab.width / 1100;
  // Locked first: Alice tries it, it holds, and the chat tells her and the DM.
  await dm.page.getByRole("button", { name: "Lock or unlock" }).click();
  await dm.page.mouse.click(...(await at(250, 150)));
  check((await dm.page.getByRole("group", { name: "docks, as you see it" }).locator(".map-overlay .door.locked").count()) === 1, "the DM locks the door");
  check((await aliceMap.locator(".map-overlay .door.locked").count()) === 0, "which looks like any closed door to Alice");
  await alice.page.mouse.click(ab.x + 250 * ak2, ab.y + 150 * ak2);
  await eventually(async () => /Wren Ashdown tries the door: it's locked\./.test(await alice.page.getByRole("region", { name: "Chat", exact: true }).innerText()), "Alice tries it: it holds, and her chat says it's locked");
  check((await dmDoors.count()) === openBefore, "the door stays shut");
  await dm.page.mouse.click(...(await at(250, 150)));
  await dm.page.getByRole("button", { name: "Lock or unlock" }).click();
  await alice.page.mouse.click(ab.x + 250 * ak2, ab.y + 150 * ak2);
  await eventually(async () => (await dmDoors.count()) === openBefore + 1, "unlocked, Alice opens it from her sheet and the DM's map shows it open");

  // ----- A dark map: the party sees only what light or darkvision reaches -----
  await dm.page.getByRole("button", { name: "Reveal all" }).click();
  await dm.page.getByLabel("Creature token").fill("Rat");
  await dm.page.getByRole("checkbox", { name: "Hidden" }).uncheck();
  await dm.page.getByRole("button", { name: "Add token" }).click();
  await openTable(alice.page);
  await eventually(async () => (await aliceMap.getByRole("button", { name: "Rat" }).count()) === 1, "a rat scurries onto the map");
  const tokensInLight = await aliceMap.locator(".token").count();
  await dm.page.getByRole("checkbox", { name: "This map is dark" }).check();
  await eventually(async () => (await aliceMap.locator(".map-overlay .darkness").count()) === 1, "on a dark map, Alice's map dims what Wren can't see");
  await eventually(async () => (await aliceMap.getByRole("button", { name: "Rat" }).count()) === 0, "and no longer shows the rat in the dark");
  await shot(alice.page, "alice-dark");
  await dm.page.getByLabel("Light Wren Ashdown carries").selectOption({ label: "Lantern, 60 ft" });
  await eventually(async () => (await aliceMap.locator(".token").count()) === tokensInLight, "Wren lights a lantern and Alice sees the rat again");
  await dm.page.getByRole("button", { name: "Lights", exact: true }).click();
  await dm.page.mouse.click(...(await at(950, 450)));
  const dmMap = dm.page.getByRole("group", { name: "docks, as you see it" });
  check((await dmMap.locator(".light-flame").count()) === 1, "the DM places a light on the map");
  await shot(dm.page, "dm-dark-map");
  check((await aliceMap.locator(".light-flame").count()) === 0, "players never get the light's marker");
  await dm.page.mouse.click(...(await at(950, 450)));
  check((await dmMap.locator(".light-flame").count()) === 0, "tapping it again takes it away");
  await dm.page.getByLabel("Light Wren Ashdown carries").selectOption({ label: "No light" });
  await dm.page.getByRole("checkbox", { name: "This map is dark" }).uncheck();
  await eventually(async () => (await aliceMap.locator(".map-overlay .darkness").count()) === 0, "lighting the map again clears the dark from Alice's map");
  await dm.page.getByRole("button", { name: "Move tokens" }).click();
  await dm.page.getByRole("button", { name: "Remove Rat" }).click();
  await openSheet(alice.page);

  // Turns light up the acting token.
  await openSheet(alice.page);
  await dmTo(dm.page, "play", "Map");
  await dm.page.getByRole("button", { name: "Reveal all" }).click();
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "Start combat" }).click();
  await dm.page.getByLabel("Creature", { exact: true }).fill("Ogre");
  await dm.page.getByLabel("Init bonus").fill("40");
  await dm.page.getByRole("button", { name: "Add and roll" }).click();
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "First turn" }).click();
  await eventually(async () => (await display.getByRole("button", { name: "Ogre, acting now" }).count()) === 1, "the display lights up the Ogre's token on its turn");
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "Next turn" }).click();
  await openTable(alice.page);
  await eventually(async () => (await aliceMap.getByRole("button", { name: "Wren Ashdown, acting now" }).count()) === 1, "and Wren's on hers");
  await shot(alice.page, "alice-map-turn");
  await shot(display, "display-map-turn");
  // Layouts: the map beside the turns (the default), the map alone, or the party and rolls with no map.
  const displayBox = await display.locator(".display-map .map-box").boundingBox();
  check(displayBox.height >= 700 && displayBox.width > 800, `the map fills the display's height beside the turn order (${Math.round(displayBox.width)} by ${Math.round(displayBox.height)})`);
  check(/Round 1/.test(await display.getByRole("complementary", { name: "Turns and party" }).innerText()), "with the round and party in the side panel");
  await display.mouse.move(640, 300);
  await display.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Map", exact: true }).click();
  await eventually(async () => (await display.getByRole("complementary", { name: "Turns and party" }).count()) === 0, "Map alone gives the map the whole screen");
  const full = await display.locator(".display-map .map-box").boundingBox();
  check(full.width >= 1270 && full.height >= 700, `edge to edge (${Math.round(full.width)} by ${Math.round(full.height)})`);
  await shot(display, "display-layout-map");
  await display.waitForTimeout(3500);
  check((await display.locator(".display-controls").evaluate((el) => getComputedStyle(el).opacity)) === "0", "the display's controls fade when the pointer rests");
  await display.reload();
  await display.locator(".display-map .map-surface").waitFor();
  check((await display.getByRole("complementary", { name: "Turns and party" }).count()) === 0, "and the layout is kept after a reload");
  await display.mouse.move(600, 300);
  await display.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Party and rolls" }).click();
  await eventually(async () => (await display.locator(".display-map").count()) === 0 && (await display.getByRole("heading", { name: "Wren Ashdown" }).count()) === 1, "Party and rolls shows the party with no map");
  await display.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Map and turns" }).click();
  await display.locator(".display-map .map-surface").waitFor();

  // ----- Scene art: the DM puts a picture up on the display, over the map, and takes it down -----
  await dmTo(dm.page, "play", "Session");
  const tableBox = dm.page.getByRole("region", { name: "Table display" });
  await tableBox.getByLabel("Picture for the table display").setInputFiles(join(FIXTURES, "docks.png"));
  await tableBox.getByRole("button", { name: "Show docks on the display" }).click();
  await eventually(async () => display.locator(".display-art img").evaluateAll((imgs) => imgs.length === 1 && imgs[0].naturalWidth > 0), "the DM puts scene art up and the display shows it in the map's place");
  check((await display.locator(".display-map").count()) === 0 && /docks/.test(await display.locator(".display-art figcaption").innerText()), "with its caption, over the map");
  await shot(display, "display-art");
  await openTable(alice.page);
  check((await alice.page.locator("img[alt='docks']").count()) === 0, "Alice's phone never gets the picture");
  await openSheet(alice.page);
  await tableBox.getByRole("button", { name: "Back to the map" }).click();
  await eventually(async () => (await display.locator(".display-art").count()) === 0 && (await display.locator(".display-map .map-surface").count()) === 1, "Back to the map puts the map up again");
  const [second] = await Promise.all([dm.page.context().waitForEvent("page"), tableBox.getByRole("button", { name: "Open another display" }).click()]);
  await second.setViewportSize({ width: 1280, height: 720 });
  await second.locator(".display-map .map-surface").waitFor();
  check((await display.locator(".display-map .map-surface").count()) === 1, "a second display opens beside the first, each with its own window");
  await second.close();

  // ----- Sound: the DM adds ambient sound and plays it from this computer -----
  // A folder of its own: browser tests running side by side would otherwise rewrite the file under the page.
  const wav = join(mkdtempSync(join(tmpdir(), "mimicbox-sound-")), "rain-on-the-docks.wav");
  {
    // Two seconds of quiet noise, as a WAV file.
    const rate = 8000, n = rate * 2, buf = Buffer.alloc(44 + n * 2);
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round((Math.random() - 0.5) * 2000), 44 + i * 2);
    writeFileSync(wav, buf);
  }
  await playTab(dm.page, "Sound");
  const soundBox = dm.page.getByRole("region", { name: "Sound", exact: true });
  await soundBox.getByLabel("Sound files").setInputFiles(wav);
  await soundBox.getByRole("button", { name: "Play rain on the docks" }).click();
  await eventually(async () => (await soundBox.getByRole("button", { name: "Stop rain on the docks" }).getAttribute("aria-pressed")) === "true", "the DM adds a sound and plays it, looping");
  check((await soundBox.getByRole("button", { name: "Stop all" }).count()) === 1, "with Stop all to hand");
  await soundBox.getByLabel("Volume of rain on the docks").fill("0.3");
  await shot(dm.page, "dm-sound");
  await soundBox.getByRole("button", { name: "Stop all" }).click();
  await eventually(async () => (await soundBox.getByRole("button", { name: "Play rain on the docks" }).count()) === 1, "Stop all stops it");

  // ----- Sound for remote players: one live stream from the DM's mix; the player taps to hear it -----
  const sendToPlayers = soundBox.getByRole("checkbox", { name: "Play for remote players too" });
  check(!(await sendToPlayers.isChecked()), "sending sound to remote players is off until the DM turns it on");
  await soundBox.getByRole("button", { name: "Play rain on the docks" }).click();
  await openTable(alice.page);
  const aliceSound = alice.page.getByRole("group", { name: "The DM's sound" });
  await alice.page.waitForTimeout(1500);
  check((await aliceSound.count()) === 0, "with it off, Alice's phone gets no sound");
  await sendToPlayers.check();
  await eventually(async () => /1 player now/.test(await soundBox.innerText()), "the DM turns it on, and sees one player is receiving it");
  /** The player's audio element: whether it plays, its volume, and whether its stream carries a live audio track. */
  const heard = (page) => page.locator("audio[data-dm-sound]").evaluate((el) => ({
    playing: !el.paused,
    volume: el.volume,
    live: !!el.srcObject && el.srcObject.getAudioTracks().some((t) => t.readyState === "live"),
  }));
  const tapToHear = aliceSound.getByRole("button", { name: "Tap to hear the DM's sound" });
  await eventually(() => tapToHear.isVisible(), "Alice is offered the DM's sound with a tap");
  check(!(await heard(alice.page)).playing, "and nothing plays before she taps");
  await shot(alice.page, "alice-sound-offer");
  await alice.page.setViewportSize({ width: 844, height: 390 });
  await eventually(
    async () => (await alice.page.locator(".table-bar").getByRole("button", { name: "Sound: tap to hear the DM's sound" }).count()) === 1,
    "held sideways, the offer sits in the map's top bar, not only in the folded panel",
  );
  await alice.page.setViewportSize({ width: 390, height: 844 });
  await tapToHear.click();
  await eventually(async () => { const h = await heard(alice.page); return h.playing && h.live; }, "after a tap her phone plays a live audio track from the DM");
  // Listen to what arrives: the DM's rain is noise, so the samples are far from silent.
  const loudness = () => alice.page.locator("audio[data-dm-sound]").evaluate(async (el) => {
    const ctx = new AudioContext();
    await ctx.resume();
    const analyser = ctx.createAnalyser();
    ctx.createMediaStreamSource(el.srcObject).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let peak = 0;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 100));
      analyser.getFloatTimeDomainData(samples);
      for (const v of samples) peak = Math.max(peak, Math.abs(v));
    }
    await ctx.close();
    return peak;
  });
  const peak = await loudness();
  check(peak > 0.002, `and it carries the DM's sound (peak ${peak.toFixed(3)})`);
  await aliceSound.getByLabel("Volume of the DM's sound").fill("0.5");
  await eventually(async () => (await heard(alice.page)).volume === 0.5, "Alice sets her own volume for it");
  await shot(alice.page, "alice-sound-playing");
  await aliceSound.getByRole("button", { name: "Mute the DM's sound" }).click();
  await eventually(async () => !(await heard(alice.page)).playing && (await tapToHear.count()) === 1, "Mute stops it on her phone");
  check(JSON.parse(await alice.page.evaluate(() => localStorage.getItem("mimicbox:dm-sound"))).volume === 0.5, "her choice and volume are kept on the phone");
  await tapToHear.click();
  await eventually(async () => (await heard(alice.page)).playing && (await heard(alice.page)).volume === 0.5, "tapping again brings it back at her volume");
  await soundBox.getByRole("button", { name: "Stop all" }).click();
  await eventually(async () => (await aliceSound.count()) === 0 && !(await heard(alice.page)).playing, "when the DM stops all sound, it stops on Alice's phone and the control goes");
  await soundBox.getByRole("button", { name: "Play rain on the docks" }).click();
  await eventually(async () => { const h = await heard(alice.page); return h.playing && h.live; }, "when the DM plays again, Alice hears it again, as she chose");
  await sendToPlayers.uncheck();
  await eventually(async () => (await aliceSound.count()) === 0 && !(await heard(alice.page)).live, "turning sending off stops it for players");
  await soundBox.getByRole("button", { name: "Stop all" }).click();
  await eventually(async () => (await soundBox.getByRole("button", { name: "Play rain on the docks" }).count()) === 1, "and the DM's own sound stops with Stop all");
  await openSheet(alice.page);
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("region", { name: "Combat" }).getByRole("button", { name: "End combat" }).click();
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "End combat" }).first().click();

  // ----- The DM changes a player's sheet: damage, healing, conditions -----
  await playTab(dm.page, "Party");
  await dm.page.getByLabel("Amount for Wren Ashdown").fill("4");
  await playTab(dm.page, "Party");
  await dm.page.getByRole("group", { name: "Change Wren Ashdown's hit points" }).getByRole("button", { name: "Damage" }).click();
  await eventually(async () => (await alice.page.getByText("The DM dealt you 4 damage.").count()) > 0, "Alice is told the DM dealt her 4 damage");
  await eventually(async () => /2\s*\/\s*12/.test(await alice.page.locator(".hp-vital").innerText()), "her sheet drops from 6 to 2 hit points");
  await playTab(dm.page, "Party");
  await eventually(async () => /2\s*\/\s*12/.test(await dm.page.locator(".member", { hasText: "Wren Ashdown" }).innerText()), "and the DM's page follows");
  await playTab(dm.page, "Party");
  await dm.page.locator(".member", { hasText: "Wren Ashdown" }).getByText("Conditions").click();
  await playTab(dm.page, "Party");
  await dm.page.getByRole("group", { name: "Wren Ashdown's conditions" }).getByRole("button", { name: "Prone" }).click();
  await eventually(async () => /Prone/.test(await alice.page.locator(".sheet-top").innerText()), "a condition from the DM shows on Alice's sheet");
  await playTab(dm.page, "Party");
  await dm.page.getByLabel("Amount for Wren Ashdown").fill("4");
  await playTab(dm.page, "Party");
  await dm.page.getByRole("group", { name: "Change Wren Ashdown's hit points" }).getByRole("button", { name: "Heal" }).click();
  await eventually(async () => /6\s*\/\s*12/.test(await alice.page.locator(".hp-vital").innerText()), "healing from the DM brings her back to 6");
  await shot(alice.page, "alice-dm-effects");
  await playTab(dm.page, "Party");
  await dm.page.getByRole("group", { name: "Wren Ashdown's conditions" }).getByRole("button", { name: "Prone" }).click();
  await eventually(async () => !/Prone/.test(await alice.page.locator(".sheet-top").innerText()), "and clearing it removes it");

  // ----- World notes: entries and paragraphs revealed separately -----
  await dmTo(dm.page, "world");
  const world = dm.page.getByRole("region", { name: "World" });
  const entry = dm.page.getByRole("form", { name: "World entry" });
  await world.getByRole("button", { name: "New place" }).click();
  await entry.getByLabel("Place name").fill("Port Ashen");
  await entry.getByLabel("Paragraph 1").fill("A rain-soaked harbour town. Ask for [[Mara the ferrywoman]].");
  await entry.getByRole("button", { name: "Only you" }).click();
  await entry.getByRole("checkbox", { name: "Players know about this place" }).check();
  await entry.getByLabel("Picture of Port Ashen").setInputFiles(join(FIXTURES, "docks.png"));
  await entry.getByRole("button", { name: "Picture shown to players" }).click();
  await entry.getByRole("button", { name: "Save place" }).click();
  await world.getByRole("button", { name: "New place" }).click();
  await entry.getByLabel("Place name").fill("The Drowned Vault");
  await entry.getByLabel("Paragraph 1").fill("Under the lighthouse.");
  await entry.getByRole("button", { name: "Save place" }).click();
  await world.getByRole("button", { name: "New person" }).click();
  await entry.getByLabel("Person name").fill("Mara the ferrywoman");
  await entry.getByLabel("Inside").selectOption({ label: "Port Ashen" });
  await entry.getByLabel("Paragraph 1").fill("Grey cloak, kind eyes.");
  await entry.getByRole("button", { name: "Only you" }).click();
  await entry.getByRole("button", { name: "Add a paragraph" }).click();
  await entry.getByLabel("Paragraph 2").fill("Secretly serves the drowned god.");
  await entry.getByLabel("Picture of Mara the ferrywoman").setInputFiles(join(FIXTURES, "docks.png"));
  await entry.getByRole("button", { name: "Picture shown to players" }).waitFor();
  await entry.getByRole("checkbox", { name: "Players know about this person" }).check();
  await shot(dm.page, "dm-world");
  await entry.getByRole("button", { name: "Save person" }).click();
  const maraPage = world.getByRole("article", { name: "Mara the ferrywoman" });
  await maraPage.waitFor();
  check(/Port Ashen/.test(await maraPage.locator(".entry-trail").innerText()) && (await maraPage.locator(".entry-block.veil").count()) === 1, "the DM sees Mara as a page: where she is, and her secret in the dashed outline");
  await shot(dm.page, "dm-world-page");
  await eventually(async () => (await alice.page.getByRole("button", { name: "Journal" }).count()) > 0, "Alice's sheet gets a journal");
  await alice.page.getByRole("button", { name: "Journal" }).click();
  const journal = alice.page.getByRole("dialog");
  await journal.getByText("Mara the ferrywoman").click();
  const read = await journal.innerText();
  check(/Port Ashen/.test(read) && /In Port Ashen/.test(read) && /Grey cloak, kind eyes/.test(read), "Alice reads Port Ashen and Mara's public description");
  check(!/drowned god/i.test(read) && !/Drowned Vault/.test(read) && !/lighthouse/.test(read), "but not Mara's secret or the hidden place");
  await journal.locator(".entry-trail").getByRole("button", { name: "Port Ashen" }).click();
  await eventually(async () => journal.locator("img.handout-image").evaluateAll((imgs) => imgs.length === 1 && imgs[0].alt === "Port Ashen" && imgs[0].naturalWidth > 0), "Alice sees Port Ashen's picture, and not Mara's hidden portrait");
  await shot(alice.page, "alice-journal");
  await journal.locator(".prose").getByRole("button", { name: "Mara the ferrywoman" }).click();
  await journal.getByRole("heading", { name: "Mara the ferrywoman" }).waitFor();
  check(true, "a [[link]] in Port Ashen's text takes Alice to Mara's page");
  await maraPage.getByRole("button", { name: "Paragraph only for you. Show it to players." }).click();
  await eventually(async () => /drowned god/.test(await journal.innerText()), "the DM shows Mara's secret from her page, and Alice reads it");
  await maraPage.getByRole("button", { name: "Paragraph shown to players. Hide it." }).last().click();
  await eventually(async () => !/drowned god/.test(await journal.innerText()), "hiding it again takes it out of Alice's journal");
  await alice.page.keyboard.press("Escape");

  // ----- Replacing the link keeps out anyone holding the old one -----
  await dmTo(dm.page, "players");
  await dm.page.getByRole("button", { name: "Replace link" }).click();
  await eventually(async () => (await dm.page.getByRole("textbox", { name: "Invite link" }).inputValue()) !== invite, "the DM replaces the invite link");
  const newInvite = await dm.page.getByRole("textbox", { name: "Invite link" }).inputValue();
  await bringCharacter(bob.page, "bram.mimicbox-character");
  await joinGame(bob.page, invite, "Bob");
  await bob.page.getByRole("heading", { name: "Bram Hollis" }).waitFor();
  await bob.page.waitForTimeout(3000);
  check(/Waiting for the DM of The Sunken Bell/.test(await bob.page.locator(".sheet-top").innerText()), "Bob's old link finds no game");
  check(!/Bram Hollis/.test(await text(dm.page)), "and Bram never reaches the DM");
  await joinGame(bob.page, newInvite, "Bob");
  await eventually(async () => /At The Sunken Bell/.test(await bob.page.locator(".sheet-top").innerText()), "Bob joins with the new link");
  await eventually(async () => /Bram Hollis/.test(await text(dm.page)), "the DM sees Bram");

  // Alice's link was replaced too: she is told why after reconnecting.
  await alice.page.reload();
  await alice.page.getByRole("heading", { name: "Wren Ashdown" }).waitFor();
  await alice.page.waitForTimeout(3000);
  check(!/At The Sunken Bell/.test(await alice.page.locator(".sheet-top").innerText()), "Alice's replaced link no longer connects");
  await joinGame(alice.page, newInvite, "Alice");
  await eventually(async () => /At The Sunken Bell/.test(await alice.page.locator(".sheet-top").innerText()), "Alice rejoins with the new link");

  // ----- Encounters: prepared ahead, run in one tap -----
  await dmTo(dm.page, "encounters");
  await dm.page.getByRole("button", { name: "New encounter" }).click();
  const encounterForm = dm.page.getByRole("region", { name: "Encounter" });
  await encounterForm.getByLabel("Encounter name").fill("Docks ambush");
  await encounterForm.getByLabel("Map").selectOption({ label: "docks" });
  await encounterForm.locator("summary", { hasText: "Add from the bestiary" }).click();
  await encounterForm.getByLabel("How many", { exact: true }).fill("2");
  await encounterForm.getByLabel("Search the bestiary").fill("goblin war");
  await encounterForm.getByRole("button", { name: "Add 2 Goblin Warrior" }).click();
  await encounterForm.getByLabel("How many", { exact: true }).fill("1");
  await encounterForm.getByLabel("Search the bestiary").fill("goblin boss");
  await encounterForm.getByRole("button", { name: "Add Goblin Boss" }).click();
  const bossRow = encounterForm.getByRole("list", { name: "Creatures in this encounter" }).getByRole("listitem").filter({ hasText: "Goblin Boss" });
  await bossRow.getByRole("button", { name: "Seen" }).click();
  check(/Total 300 XP/.test(await encounterForm.innerText()), "the DM prepares an encounter from the bestiary: two Goblin Warriors and a hidden Goblin Boss, 300 XP");
  {
    const text = await encounterForm.innerText();
    const m = /Total 300 XP: (low difficulty|moderate difficulty|high difficulty|past high difficulty) for the party, (\d+) characters? at level (\d+)/.exec(text);
    check(m !== null && /Budgets are [\d,]+ XP for low, [\d,]+ for moderate and [\d,]+ for high/.test(text), `the encounter shows its difficulty against the party who joined, with the budgets (${m ? m.slice(1).join(", ") : text.slice(0, 200)})`);
  }
  await shot(dm.page, "dm-encounter");
  await encounterForm.getByRole("button", { name: "Save encounter" }).click();
  check(/2 Goblin Warrior, 1 Goblin Boss \(hidden\)/.test(await dm.page.getByRole("region", { name: "Encounters" }).innerText()), "and saves it for later");
  await dmTo(dm.page, "play", "Fight");
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "Run Docks ambush" }).click();
  const order = dm.page.getByRole("list", { name: "Initiative order" });
  await eventually(async () => /Goblin Boss/.test(await order.innerText()) && (await order.getByText(/^Goblin Warrior \d+$/).count()) >= 2, "Run starts the fight with every creature in the turn order");
  check((await dm.page.getByRole("group", { name: "docks, as you see it" }).getByRole("button", { name: /Goblin Boss/ }).count()) === 1, "and puts their tokens on the encounter's map");
  await eventually(async () => (await dm.page.getByRole("group", { name: "docks, as you see it" }).getByRole("button", { name: /^Goblin Boss.*, \d+ of \d+ hit points/ }).count()) === 1, "the DM's map gives each creature in the fight a hit point bar, its button saying the numbers");
  await openTable(alice.page);
  check(!/hit points/.test(await aliceMap.innerHTML()), "players' maps never get them");
  await openSheet(alice.page);
  await eventually(async () => (await alice.page.locator(".combat-banner").count()) === 1, "Alice's sheet shows the fight");
  await openTable(alice.page);
  check(!/Goblin Boss/.test(await alice.page.locator("body").innerText()), "but never the hidden Goblin Boss, in the turn order or on the map");
  await openSheet(alice.page);

  // ----- A co-DM helps run the fight from a second computer, then loses access at once (ADR 0009) -----
  {
  const sam = await device("Sam", { width: 1366, height: 900 });
  await dmTo(dm.page, "players");
  const coDmBox = dm.page.getByRole("region", { name: "Co-DM" });
  await coDmBox.getByRole("button", { name: "Invite a co-DM" }).click();
  await coDmBox.getByLabel("Your name, as co-DMs see it").fill("Morgan");
  await coDmBox.getByLabel("Your name, as co-DMs see it").press("Enter");
  const coDmField = coDmBox.getByRole("textbox", { name: "Co-DM link" });
  await coDmField.waitFor();
  const coDmUrl = await coDmField.inputValue();
  check(/studio\.html#\/co-dm\/[\w-]+$/.test(coDmUrl) && !coDmUrl.includes(newInvite.split("#/join/")[1]), "the DM makes a co-DM link, separate from the players' invite");
  check((await coDmBox.getByRole("img", { name: "QR code of the co-DM link" }).locator("svg").count()) === 1, "shown with a QR code");
  await shot(dm.page, "dm-co-dm-invite");
  // Someone opening it as a player's invite is told it isn't for a character sheet.
  {
    const stranger = await device("Stranger", { width: 390, height: 844 });
    await stranger.page.goto(`${base}#/join/${coDmUrl.split("#/co-dm/")[1]}`);
    await eventually(async () => /This is a co-DM link/.test(await text(stranger.page)), "the co-DM link doesn't seat a player");
    check((await stranger.page.getByRole("button", { name: "Join the game" }).count()) === 0, "and offers no way to join with it");
    await stranger.context.close();
  }

  await sam.page.goto(coDmUrl);
  await sam.page.getByRole("heading", { name: "Help run The Sunken Bell" }).waitFor();
  await sam.page.getByLabel("Your name").fill("Sam");
  await sam.page.getByRole("button", { name: "Join as co-DM" }).click();
  await eventually(async () => /The Sunken Bell[\s\S]*Co-DM, hosted by Morgan/.test(await sam.page.locator(".studio-bar").innerText()), "Sam's studio says he is co-DM of The Sunken Bell, hosted by Morgan");
  const samOrder = sam.page.getByRole("list", { name: "Initiative order" });
  await eventually(async () => /Hidden from players/.test(await samOrder.getByRole("listitem").filter({ hasText: "Goblin Boss" }).innerText()), "Sam sees the whole fight, the hidden Goblin Boss too");
  await eventually(async () => /Sam\s*Here/.test(await coDmBox.innerText()), "the DM sees Sam connected, under Players");
  const samMap = sam.page.getByRole("group", { name: "docks, as you see it" });
  await eventually(async () => samMap.locator(".map-surface > img").evaluateAll((imgs) => imgs.length === 6 && imgs.every((i) => i.complete && i.naturalWidth > 0)), "and the map in play, every tile of it, as the DM sees it");
  check((await sam.page.getByRole("navigation", { name: "Prepare" }).count()) === 0 && (await sam.page.getByRole("button", { name: "Delete map" }).count()) === 0, "with Play only: preparing and deleting stay with the DM");
  await shot(sam.page, "co-dm-play");

  // Sam runs a turn and wounds a goblin; the DM's studio follows.
  await dmTo(dm.page, "play", "Fight");
  const dmCurrent = async () => {
    const li = dm.page.getByRole("list", { name: "Initiative order" }).locator('li[aria-current="true"]');
    return (await li.count()) ? li.innerText() : "";
  };
  const turnBefore = await dmCurrent();
  await sam.page.getByRole("region", { name: "Combat" }).getByRole("button", { name: /^(First|Next) turn$/ }).click();
  await eventually(async () => (await dmCurrent()) !== turnBefore && (await dmCurrent()) !== "", "Sam advances the turn, and the DM's turn order moves on");
  const hpBefore = Number(await dm.page.getByLabel("Goblin Warrior 1 hit points").inputValue());
  await sam.page.getByRole("button", { name: "Goblin Warrior 1 loses 1 HP" }).click();
  await sam.page.getByRole("button", { name: "Goblin Warrior 1 loses 1 HP" }).click();
  await playTab(dm.page, "Fight");
  await eventually(async () => Number(await dm.page.getByLabel("Goblin Warrior 1 hit points").inputValue()) === hpBefore - 2, `Sam deals Goblin Warrior 1 two damage: the DM sees ${hpBefore - 2} hit points`);
  // The DM's own change reaches Sam too: after the first view, the host sends him only what changed.
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "Goblin Warrior 1 loses 1 HP" }).click();
  await eventually(async () => Number(await sam.page.getByLabel("Goblin Warrior 1 hit points").inputValue()) === hpBefore - 3, `the DM deals one more, and Sam's studio shows ${hpBefore - 3} hit points`);
  // Sam hides a goblin and brings it back: Alice's turn order follows.
  const samGoblin2 = samOrder.getByRole("listitem").filter({ hasText: "Goblin Warrior 2" });
  await openTable(alice.page);
  const aliceOrder = alice.page.locator(".table-view").getByRole("list", { name: "Initiative order" });
  await eventually(async () => /Goblin Warrior 2/.test(await aliceOrder.innerText()), "Alice sees Goblin Warrior 2 in the turn order");
  await samGoblin2.getByRole("button", { name: "Hide" }).click();
  await eventually(async () => !/Goblin Warrior 2/.test(await aliceOrder.innerText()), "Sam hides it, and it leaves Alice's turn order");
  await samGoblin2.getByRole("button", { name: "Reveal" }).click();
  await eventually(async () => /Goblin Warrior 2/.test(await aliceOrder.innerText()), "Sam reveals it again, and Alice sees it");
  // Sam marks it restrained, until removed; Alice sees it, then Sam takes it off.
  await samGoblin2.locator("summary", { hasText: "Conditions" }).click();
  await samGoblin2.getByRole("group", { name: "Add a condition to Goblin Warrior 2" }).getByRole("button", { name: "Restrained" }).click();
  const aliceGoblin2 = aliceOrder.getByRole("listitem").filter({ hasText: "Goblin Warrior 2" });
  await eventually(async () => /Restrained/.test(await aliceGoblin2.innerText()), "Sam marks Goblin Warrior 2 restrained, and Alice sees it");
  // Its token carries a marker on every map, and its button names the condition.
  await eventually(async () => (await aliceMap.getByRole("button", { name: /^Goblin Warrior 2, restrained/ }).count()) === 1, "Alice's map marks the goblin's token, and its button says it is restrained");
  await eventually(async () => (await samMap.getByRole("button", { name: /^Goblin Warrior 2, restrained/ }).count()) === 1, "so does Sam's");
  await eventually(async () => (await dm.page.getByRole("group", { name: "docks, as you see it" }).getByRole("button", { name: /^Goblin Warrior 2, restrained/ }).count()) === 1, "and the DM's");
  await shot(alice.page, "alice-condition-marker");
  await samGoblin2.getByRole("button", { name: "Remove restrained from Goblin Warrior 2" }).click();
  await eventually(async () => !/Restrained/.test(await aliceGoblin2.innerText()), "Sam removes it, and it leaves Alice's turn order");
  await eventually(async () => (await aliceMap.getByRole("button", { name: /^Goblin Warrior 2(, acting now)?$/ }).count()) === 1, "and the marker leaves the goblin's token on Alice's map");
  // A player character's conditions show the same way: Sam knocks Wren prone from her party card.
  await playTab(sam.page, "Party");
  await sam.page.locator(".member", { hasText: "Wren Ashdown" }).getByText("Conditions").click();
  const samWrenConditions = sam.page.getByRole("group", { name: "Wren Ashdown's conditions" });
  await samWrenConditions.getByRole("button", { name: "Prone" }).click();
  const aliceWren = aliceOrder.getByRole("listitem").filter({ hasText: "Wren Ashdown" });
  await eventually(async () => (await aliceMap.getByRole("button", { name: /^Wren Ashdown, prone/ }).count()) === 1, "Sam knocks Wren prone: her token on Alice's map says so");
  await eventually(async () => /Prone/.test(await aliceWren.innerText()), "and Alice's turn order");
  await playTab(dm.page, "Fight");
  await eventually(async () => /Player[^\n]*, prone/.test(await dm.page.getByRole("list", { name: "Initiative order" }).getByRole("listitem").filter({ hasText: "Wren Ashdown" }).innerText()), "and the DM's");
  await eventually(async () => (await samWrenConditions.getByRole("button", { name: "Prone" }).getAttribute("aria-pressed")) === "true", "Sam's card for Wren shows her prone");
  await samWrenConditions.getByRole("button", { name: "Prone" }).click();
  await eventually(async () => (await aliceMap.getByRole("button", { name: /^Wren Ashdown, prone/ }).count()) === 0 && !/Prone/.test(await aliceWren.innerText()), "standing up clears the marker and the turn order");
  await openSheet(alice.page);
  // A handout, shown by Sam.
  await playTab(sam.page, "Handouts");
  await sam.page.getByRole("button", { name: "Show The ferryman's letter" }).click();
  await eventually(async () => (await alice.page.getByText("New handout: The ferryman's letter").count()) > 0, "Sam shows a handout and Alice gets it");
  await playTab(dm.page, "Session");
  await eventually(async () => (await dm.page.getByRole("button", { name: "Hide The ferryman's letter" }).count()) === 1, "and the DM's studio shows it as shown");
  await sam.page.getByRole("button", { name: "Hide The ferryman's letter" }).click();
  await eventually(async () => (await dm.page.getByRole("button", { name: "Show The ferryman's letter" }).count()) === 1, "Sam hides it again");
  // A secret roll goes to the DM, never to players.
  await playTab(sam.page, "Chat");
  await sam.page.getByLabel("For", { exact: true }).fill("Ambush check");
  await sam.page.getByRole("button", { name: "Roll in secret" }).click();
  await playTab(dm.page, "Chat");
  await eventually(async () => /Co-DM \(Sam\): Ambush check/.test(await dm.page.getByRole("list", { name: "Chat and rolls" }).innerText()), "Sam's secret roll lands in the DM's log");
  await alice.page.waitForTimeout(800);
  check(!/Ambush check/.test(await alice.page.locator("body").innerText()), "and never reaches Alice");
  // Reveal and hide a square on the map in play.
  // The count sits in Play's Map tab, with the map's settings.
  await playTab(dm.page, "Map");
  const dmRevealed = async () => Number(/(\d+) of 66 squares revealed/.exec(await dm.page.locator(".studio-play").innerText())?.[1]);
  const paintSam = async (tool) => {
    await sam.page.getByRole("group", { name: "Map tool" }).getByRole("button", { name: tool }).click();
    const sb = await samMap.locator(".map-surface").boundingBox();
    const sk = sb.width / 1100;
    await sam.page.mouse.move(sb.x + 1050 * sk, sb.y + 550 * sk);
    await sam.page.mouse.down();
    await sam.page.mouse.move(sb.x + 1052 * sk, sb.y + 552 * sk, { steps: 2 });
    await sam.page.mouse.up();
  };
  await paintSam("Reveal squares");
  await dm.page.waitForTimeout(800);
  const shown = await dmRevealed();
  await paintSam("Hide squares");
  await eventually(async () => (await dmRevealed()) === shown - 1, "Sam hides a square on the map in play, and the DM's map follows");
  await paintSam("Reveal squares");
  await eventually(async () => (await dmRevealed()) === shown, "and reveals it again");
  await shot(dm.page, "dm-after-co-dm");
  // Phone width and the light theme.
  await sam.page.setViewportSize({ width: 390, height: 844 });
  await sam.page.locator("aside.play-below").waitFor();
  const samWidth = await sam.page.evaluate(() => document.documentElement.scrollWidth);
  check(samWidth <= 390, `on a phone the co-DM's Play fits the width (${samWidth} pixels)`);
  await shot(sam.page, "co-dm-phone");
  await sam.page.evaluate(() => localStorage.setItem("mimicbox:theme", "light"));
  await sam.page.reload();
  await sam.page.getByRole("button", { name: "Join as co-DM" }).click();
  await eventually(async () => (await samOrder.count()) === 1, "after a reload Sam joins again, his name remembered");
  await shot(sam.page, "co-dm-phone-light");
  await sam.page.setViewportSize({ width: 1366, height: 900 });
  await samMap.waitFor();
  await shot(sam.page, "co-dm-play-light");
  await sam.page.evaluate(() => localStorage.setItem("mimicbox:theme", "dark"));
  await dmTo(dm.page, "players");
  await eventually(async () => (await coDmBox.getByRole("list", { name: "Co-DMs" }).getByRole("listitem").count()) === 1, "and is still one co-DM, not two");

  // The DM ends co-DM access: Sam's studio empties at once and gets nothing more.
  await coDmBox.getByRole("button", { name: "End co-DM access" }).click();
  await coDmBox.getByRole("button", { name: "End co-DM access now" }).click();
  await eventually(async () => /You're no longer co-DM of The Sunken Bell/.test(await sam.page.locator("body").innerText()), "the DM ends co-DM access and Sam is told at once");
  check(!/Goblin|ferryman|Ambush/.test(await sam.page.locator("body").innerText()), "with nothing of the game left on his screen");
  check((await coDmBox.getByRole("list", { name: "Co-DMs" }).count()) === 0 && (await coDmBox.getByRole("button", { name: "Invite a co-DM" }).count()) === 1, "and the DM's Players tab no longer lists him");
  await shot(sam.page, "co-dm-ended");
  await dmTo(dm.page, "play", "Fight");
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "Next turn" }).click();
  await dm.page.waitForTimeout(1500);
  check(!/Goblin|Round/.test(await sam.page.locator("body").innerText()), "the next turn reaches the party, not Sam");
  await sam.page.reload();
  await sam.page.getByRole("button", { name: "Join as co-DM" }).click();
  await sam.page.waitForTimeout(4000);
  check(!/Co-DM, hosted by|Goblin/.test(await sam.page.locator("body").innerText()), "and the old co-DM link opens nothing");
  await sam.context.close();
  }
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("region", { name: "Combat" }).getByRole("button", { name: "End combat" }).click();
  await playTab(dm.page, "Fight");
  await dm.page.getByRole("button", { name: "End combat" }).first().click();

  // ----- Scenes: the plan, in order, played one tap at a time -----
  await dmTo(dm.page, "scenes");
  const planScene = async (title, notes, pick) => {
    await dm.page.getByRole("button", { name: "New scene" }).click();
    const form = dm.page.getByRole("region", { name: "Scene", exact: true });
    await form.getByLabel("Scene title").fill(title);
    await form.getByLabel("Notes for you").fill(notes);
    await pick(form);
    await form.getByRole("button", { name: "Save scene" }).click();
  };
  await planScene("Arrival at the docks", "Mara waits by the **boat**.", async (form) => {
    await form.getByLabel("Map").selectOption({ label: "docks" });
    await form.getByRole("group", { name: "Handouts to give" }).getByLabel("The ferryman's letter").check();
  });
  await planScene("Trouble on the pier", "They strike when the bell rings.", (form) => form.getByLabel("Fight").selectOption({ label: "Docks ambush" }));
  const plan = dm.page.getByRole("region", { name: "Scenes", exact: true });
  await plan.getByRole("button", { name: "Move Trouble on the pier earlier" }).click();
  check(/Trouble on the pier[\s\S]*Arrival at the docks/.test(await plan.innerText()), "the DM plans two scenes and reorders them");
  await plan.getByRole("button", { name: "Move Trouble on the pier later" }).click();
  check(/docks map, 1 handout/.test(await plan.innerText()) && /Docks ambush/.test(await plan.innerText()), "each lists what it gathers");
  // Adventures group the scenes: a title and a summary for the DM, and scenes in order.
  const planAdventure = async (title, summary) => {
    await plan.getByRole("button", { name: "New adventure" }).click();
    const form = dm.page.getByRole("region", { name: "Adventure", exact: true });
    await form.getByLabel("Adventure title").fill(title);
    await form.getByLabel("Summary for you").fill(summary);
    await form.getByRole("button", { name: "Save adventure" }).click();
  };
  const moveTo = async (scene, adventure) => {
    await plan.getByRole("button", { name: `Edit ${scene}` }).click();
    const form = dm.page.getByRole("region", { name: "Scene", exact: true });
    await form.getByLabel("Adventure").selectOption({ label: adventure });
    await form.getByRole("button", { name: "Save scene" }).click();
  };
  await planAdventure("The drowned choir", "The cult wants the bell rung at the spring tide.");
  await moveTo("Arrival at the docks", "The drowned choir");
  await moveTo("Trouble on the pier", "The drowned choir");
  const choir = plan.getByRole("region", { name: "Adventure: The drowned choir" });
  check(/The drowned choir[\s\S]*bell rung at the spring tide[\s\S]*Arrival at the docks[\s\S]*Trouble on the pier/.test(await choir.innerText()), "the DM groups both scenes into an adventure, in order");
  // A new scene joins the newest adventure unless the DM picks another.
  await planAdventure("Beneath the harbour", "The bell's vault, under the water.");
  await planScene("Into the vault", "Cold, dark, and the bell is humming.", async () => {});
  check(/Into the vault/.test(await plan.getByRole("region", { name: "Adventure: Beneath the harbour" }).innerText()), "a new scene goes into the newest adventure");
  await plan.getByRole("button", { name: "Move Beneath the harbour earlier" }).click();
  check(/Beneath the harbour[\s\S]*Into the vault[\s\S]*The drowned choir[\s\S]*Arrival at the docks/.test(await plan.innerText()), "adventures move with their scenes");
  await plan.getByRole("button", { name: "Move Beneath the harbour later" }).click();
  // Removing an adventure keeps its scenes, in no adventure.
  await planAdventure("Side trips", "");
  await planScene("A side quest", "The fishwife's lost cat.", async () => {});
  await plan.getByRole("button", { name: "Edit Side trips" }).click();
  const advForm = dm.page.getByRole("region", { name: "Adventure", exact: true });
  await advForm.getByRole("button", { name: "Remove", exact: true }).click();
  await advForm.getByRole("button", { name: "Remove Side trips, keep its scene" }).click();
  await plan.getByRole("region", { name: "Scenes in no adventure" }).getByText("A side quest").waitFor();
  check((await plan.getByRole("region", { name: "Adventure: Side trips" }).count()) === 0, "removing an adventure keeps its scene, in no adventure");
  check(
    /The drowned choir[\s\S]*Arrival at the docks[\s\S]*Trouble on the pier[\s\S]*Beneath the harbour[\s\S]*Into the vault[\s\S]*In no adventure[\s\S]*A side quest/.test(await plan.innerText()),
    "the plan reads adventure by adventure",
  );
  await shot(dm.page, "dm-scenes");
  {
    const size = dm.page.viewportSize();
    await dm.page.setViewportSize({ width: 390, height: 844 });
    const width = await dm.page.evaluate(() => document.documentElement.scrollWidth);
    check(width <= 390, `on a phone the adventures fit the width (${width} pixels)`);
    await shot(dm.page, "dm-scenes-phone");
    await dm.page.setViewportSize(size);
  }
  await dmTo(dm.page, "play", "Session");
  const sceneBox = dm.page.getByRole("region", { name: "Scene", exact: true });
  await sceneBox.getByRole("button", { name: "Begin Arrival at the docks" }).click();
  await eventually(async () => /Mara waits by the boat/.test(await sceneBox.innerText()), "in Play, the first scene begins with the DM's notes");
  check(/The drowned choir, scene 1 of 2/.test(await sceneBox.innerText()), "under the adventure's title");
  check((await dm.page.getByRole("group", { name: "docks, as you see it" }).count()) === 1, "and its map showing");
  await sceneBox.getByRole("button", { name: "Show The ferryman's letter" }).click();
  await eventually(async () => (await sceneBox.getByRole("button", { name: "Hide The ferryman's letter" }).count()) === 1, "its handout is shown from the scene");
  await sceneBox.getByRole("button", { name: "Hide The ferryman's letter" }).click();
  await shot(dm.page, "dm-scene-play");
  await sceneBox.getByRole("button", { name: "Next scene: Trouble on the pier" }).click();
  await eventually(async () => (await sceneBox.getByRole("button", { name: "Run Docks ambush" }).count()) === 1, "Next moves on to the ambush, with its fight one tap away");
  check((await sceneBox.getByRole("button", { name: /^Next scene/ }).count()) === 0 && /The last scene of The drowned choir/.test(await sceneBox.innerText()), "Next stays in the adventure: the ambush is its last scene");
  await sceneBox.getByRole("button", { name: "Finish adventure" }).click();
  await eventually(async () => /The drowned choir is finished[\s\S]*Next adventure: Beneath the harbour/.test(await sceneBox.innerText()), "finishing it says so and offers the next adventure");
  await shot(dm.page, "dm-adventure-finished");
  await sceneBox.getByRole("button", { name: "Begin Into the vault" }).click();
  await eventually(async () => /Beneath the harbour, scene 1 of 1/.test(await sceneBox.innerText()), "whose first scene begins");
  await sceneBox.getByRole("button", { name: "Finish adventure" }).click();
  await sceneBox.getByRole("button", { name: "Begin A side quest" }).click();
  await sceneBox.getByRole("button", { name: "Finish scene" }).click();
  await eventually(async () => /Every planned scene has been played/.test(await sceneBox.innerText()), "and finishing the last scene says the plan is done");
  const sessionRegion = dm.page.getByRole("region", { name: "Session", exact: true });
  await sessionRegion.getByRole("button", { name: /^Show all \d+ lines$/ }).click();
  const sceneLog = await sessionRegion.getByRole("list", { name: "Session log" }).innerText();
  check(/Adventure: The drowned choir/.test(sceneLog) && /Scene: Arrival at the docks/.test(sceneLog), "the session log marks where each adventure and scene began");
  await sessionRegion.getByRole("button", { name: "Show the latest only" }).click();
  await alice.page.locator(".chip-table").click();
  check(!/Arrival at the docks|Mara waits|drowned choir|spring tide/i.test(await alice.page.getByRole("dialog").innerText()), "and Alice never sees the plan or its adventures");
  await alice.page.keyboard.press("Escape");

  // ----- A reconnect doesn't repeat anything -----
  await dmTo(dm.page, "play", "Chat");
  const rollsBefore = await dm.page.getByRole("list", { name: "Chat and rolls" }).locator("li").count();
  await alice.page.reload();
  await alice.page.getByRole("heading", { name: "Wren Ashdown" }).waitFor();
  await eventually(async () => /At The Sunken Bell/.test(await alice.page.locator(".sheet-top").innerText()), "Alice's sheet reconnects by itself after a reload");
  await dm.page.waitForTimeout(1500);
  await playTab(dm.page, "Chat");
  check((await dm.page.getByRole("list", { name: "Chat and rolls" }).locator("li").count()) === rollsBefore, "reconnecting adds no rolls");
  await playTab(dm.page, "Party");
  check((await dm.page.locator(".member").count()) === 2, "and no extra party members");
  await shot(dm.page, "dm-party");
  // Play mode fits the DM's screen too: on a phone the map comes first and the play panel follows below it.
  const dmSize = dm.page.viewportSize();
  await dm.page.setViewportSize({ width: 390, height: 844 });
  // Wait for the phone layout itself: the wide layout has a "Play panel" too, so waiting for that name alone
  // measured before the page had switched (it failed on slower CI machines).
  const dmPanel = dm.page.locator("aside.play-below");
  await dmPanel.waitFor();
  const dmMapBox = await dm.page.locator(".play-map").boundingBox();
  const dmPanelBox = await dmPanel.boundingBox();
  check(dmPanelBox.y >= dmMapBox.y + dmMapBox.height - 1 && dmMapBox.width > 370, "on a phone, Play puts the map first, full width, and the panel below it");
  const toolPicker = dm.page.getByRole("combobox", { name: "Map tool" });
  const surfaceTop = (await dm.page.locator(".play-map .map-surface").boundingBox()).y;
  const pickerCount = await toolPicker.count();
  check(pickerCount === 1 && surfaceTop - dmMapBox.y < 230, `and its map tools are one picker, so the map starts near the top (${Math.round(surfaceTop - dmMapBox.y)} pixels down)`);
  await toolPicker.selectOption("measure");
  check((await dm.page.locator(".play-map").innerText()).includes("Drag from one square to another"), "the picker switches tools");
  await shot(dm.page, "dm-play-phone");
  await dm.page.setViewportSize(dmSize);
  // Back on a wide screen the panel moves beside the map; wait for that before typing into it.
  await dm.page.locator("aside.play-below").waitFor({ state: "detached" });

  // ----- The session ends: its log becomes a recap the party can read -----
  await dmTo(dm.page, "play", "Session");
  const sessionBox = dm.page.getByRole("region", { name: "Session" });
  await sessionBox.getByLabel("Add to the log").fill("The party swore to find the bell.");
  await sessionBox.getByRole("button", { name: "Add", exact: true }).click();
  await sessionBox.getByRole("button", { name: /^Show all \d+ lines$/ }).click();
  const logText = await sessionBox.getByRole("list", { name: "Session log" }).innerText();
  check(
    /Wren Ashdown rolled Athletics/.test(logText) && /rolled Ogre club/.test(logText) && /The party received “The ferryman's letter”/.test(logText) && /Bob joined as Bram Hollis/.test(logText) && /A fight began/.test(logText) && /The party swore to find the bell/.test(logText),
    "the log holds the rolls, the handout, Bob joining, the fights and the DM's own note",
  );
  check(/Ogre is prone\./.test(logText) && /Ogre is no longer prone\./.test(logText) && /Goblin Warrior 2 is restrained\./.test(logText), "and conditions put on creatures the party saw, and running out");
  check(!/no longer restrained/.test(logText), "but not one the co-DM took off by hand");
  check(!/Ambush|Perception|Insight|Goblin Boss|Villain/.test(logText), "and nothing the party never saw: no secret roll (the DM's or Alice's), hidden creature or hidden handout");
  await shot(dm.page, "dm-session-log");
  await sessionBox.getByRole("button", { name: "End session" }).click();
  const recapBox = dm.page.getByRole("article", { name: "Session 1" }).getByLabel("Recap");
  await recapBox.waitFor();
  const recap = await recapBox.inputValue();
  check(/## What happened/.test(recap) && /The party received “The ferryman's letter”/.test(recap) && !/Ogre club/.test(recap), "ending it opens a recap drafted from the log, without the ordinary rolls");
  await recapBox.fill(`${recap}\n\nNext time: the drowned vault.`);
  await dm.page.getByRole("article", { name: "Session 1" }).getByRole("button", { name: "Share with players" }).click();
  await eventually(async () => (await alice.page.getByText("New handout: Session 1 recap").count()) > 0, "sharing it sends Alice the recap as a handout");
  await alice.page.locator(".chip-table").click();
  await alice.page.getByRole("dialog").getByText("Session 1 recap").click();
  const aliceRecap = await alice.page.getByRole("dialog").innerText();
  check(/The party swore to find the bell/.test(aliceRecap) && /Next time: the drowned vault/.test(aliceRecap), "with the DM's edits");
  await shot(alice.page, "alice-recap");
  await alice.page.keyboard.press("Escape");
  check(await dm.page.getByRole("button", { name: "Shared with players" }).isDisabled(), "and the DM sees it is shared");
  await shot(dm.page, "dm-recap");

  // ----- Backups: the DM moves the campaign to another computer; a player restores their vault -----
  await dmTo(dm.page, "campaign");
  const [campaignFile] = await Promise.all([dm.page.waitForEvent("download"), dm.page.getByRole("button", { name: "Download a backup" }).click()]);
  check(/\.mimicbox-campaign$/.test(campaignFile.suggestedFilename()), `the DM downloads ${campaignFile.suggestedFilename()}`);
  const backupPath = join(SHOTS, "backup.mimicbox-campaign");
  await campaignFile.saveAs(backupPath);
  check(!readFileSync(backupPath, "utf8").includes(newInvite.split("/join/")[1]), "the backup holds no invite secret");
  const laptop = await device("DM laptop", { width: 1280, height: 800 });
  await laptop.page.goto(`${base}studio.html?relay=${encodeURIComponent(relayUrl)}`);
  const campaignChooser = laptop.page.waitForEvent("filechooser");
  await laptop.page.getByRole("button", { name: "Import a campaign" }).click();
  await (await campaignChooser).setFiles(backupPath);
  await laptop.page.getByRole("heading", { name: "The Sunken Bell" }).waitFor();
  await dmTo(laptop.page, "players");
  const moved = await laptop.page.locator("body").innerText();
  check(/Wren Ashdown/.test(moved) && /Bram Hollis/.test(moved) && /Imported\. Send your players the new invite link/.test(moved), "the other computer opens the campaign with its party");
  await dmTo(laptop.page, "handouts");
  const laptopLetter = laptop.page.getByRole("article", { name: "The ferryman's letter" });
  await laptopLetter.getByText("Read").click();
  await eventually(async () => laptopLetter.locator("img.handout-image").evaluateAll((imgs) => imgs.length === 1 && imgs[0].naturalWidth > 0), "with the handout's picture");
  await dmTo(laptop.page, "world");
  const laptopWorld = await laptop.page.getByRole("region", { name: "World" }).innerText();
  check(/Port Ashen/.test(laptopWorld) && /Mara the ferrywoman/.test(laptopWorld) && /The Drowned Vault/.test(laptopWorld), "with its world notes, secrets included");
  await dmTo(laptop.page, "sessions");
  check(/Session 1[\s\S]*Shared/.test(await laptop.page.getByRole("article", { name: "Session 1" }).innerText()), "with session 1 and its shared recap");
  await dmTo(laptop.page, "scenes");
  check(
    /The drowned choir[\s\S]*spring tide[\s\S]*Arrival at the docks[\s\S]*Trouble on the pier[\s\S]*Beneath the harbour[\s\S]*Into the vault[\s\S]*In no adventure[\s\S]*A side quest/.test(
      await laptop.page.getByRole("region", { name: "Scenes", exact: true }).innerText(),
    ),
    "and its adventures and scenes, in order",
  );
  await dmTo(laptop.page, "maps");
  await laptop.page.getByRole("button", { name: /^docks/ }).click();
  await eventually(async () => (await laptop.page.getByRole("group", { name: "docks, as you see it" }).locator(".map-surface > img").count()) === 6, "the map and all six of its tiles come along");
  await laptop.context.close();

  // ----- The campaign library: prepared things copied into another campaign, and used there -----
  const salt = await dm.context.newPage();
  salt.on("pageerror", (e) => errors.push(`DM, second tab: ${e.message}`));
  salt.on("console", (m) => m.type() === "error" && errors.push(`DM, second tab: ${m.text()}`));
  await salt.goto(`${base}studio.html?relay=${encodeURIComponent(relayUrl)}`);
  await salt.getByLabel("Campaign name").fill("The Salt Road");
  await salt.getByRole("button", { name: "Create campaign" }).click();
  await salt.getByRole("heading", { name: "The Salt Road" }).waitFor();
  // Rain plays in The Sunken Bell while the DM copies: copying doesn't change what's playing.
  await dmTo(dm.page, "play", "Sound");
  const bellSound = dm.page.getByRole("region", { name: "Sound", exact: true });
  await bellSound.getByRole("button", { name: "Play rain on the docks" }).click();
  await eventually(async () => (await bellSound.getByRole("button", { name: "Stop rain on the docks" }).count()) === 1, "rain plays in The Sunken Bell");
  await dmTo(dm.page, "world");
  await dmTo(dm.page, "campaign");
  const copyBox = dm.page.getByRole("region", { name: "Copy to another campaign" });
  await copyBox.getByLabel("Copy into").selectOption({ label: "The Salt Road" });
  await copyBox.getByRole("group", { name: "Adventures" }).getByLabel(/^The drowned choir/).check();
  check(
    (await copyBox.getByRole("group", { name: "Maps" }).getByLabel("docks").isChecked()) &&
      (await copyBox.getByRole("group", { name: "Encounters" }).getByLabel("Docks ambush").isChecked()) &&
      (await copyBox.getByRole("group", { name: "Handouts" }).getByLabel("The ferryman's letter").isChecked()),
    "ticking an adventure ticks the map, fight and handout its scenes use",
  );
  await copyBox.getByRole("group", { name: "World entries" }).getByLabel("Port Ashen", { exact: true }).check();
  check(await copyBox.getByRole("group", { name: "World entries" }).getByLabel("Mara the ferrywoman").isChecked(), "ticking Port Ashen ticks Mara, who is inside it");
  await copyBox.getByRole("group", { name: "Pictures for the table" }).getByLabel("docks").check();
  await eventually(async () => copyBox.getByRole("group", { name: "Pictures for the table" }).locator("img").evaluateAll((imgs) => imgs.length === 1 && imgs[0].naturalWidth > 0), "the picture for the table shows beside its caption in the picker");
  await copyBox.getByRole("group", { name: "Sounds" }).getByLabel("rain on the docks").check();
  await shot(dm.page, "dm-copy-to-campaign");
  await copyBox.getByRole("button", { name: "Copy to The Salt Road" }).click();
  const copiedNote = await copyBox.getByRole("status").innerText();
  check(/Copied 1 map, \d world entr(y|ies), 1 handout, 1 encounter, 1 adventure with 2 scenes, 1 picture for the table and 1 sound to The Salt Road\. None of it is shown/.test(copiedNote), `the DM copies them and is told what arrived (${copiedNote.split("\n")[0]})`);
  await dmTo(dm.page, "play", "Sound");
  check((await bellSound.getByRole("button", { name: "Stop rain on the docks" }).getAttribute("aria-pressed")) === "true", "the rain is still playing in The Sunken Bell after the copy");
  await bellSound.getByRole("button", { name: "Stop all" }).click();
  await eventually(async () => (await bellSound.getByRole("button", { name: "Play rain on the docks" }).count()) === 1, "and stops with Stop all");
  // The other tab had The Salt Road open: it takes the copies instead of saving over them.
  await dmTo(salt, "world");
  await salt.getByRole("region", { name: "World" }).getByRole("button", { name: /Port Ashen/ }).first().click();
  await eventually(async () => salt.locator("img.handout-image").evaluateAll((imgs) => imgs.some((i) => i.alt === "Port Ashen" && i.naturalWidth > 0)), "Port Ashen arrives in The Salt Road with its picture");
  check((await salt.getByRole("button", { name: "Picture only for you" }).count()) === 1 && (await salt.getByRole("button", { name: "Picture shown to players" }).count()) === 0, "hidden from players, though it was shown in The Sunken Bell");
  await dmTo(salt, "scenes");
  const saltPlan = await salt.getByRole("region", { name: "Scenes", exact: true }).innerText();
  check(/The drowned choir[\s\S]*Arrival at the docks[\s\S]*docks map, 1 handout[\s\S]*Trouble on the pier[\s\S]*Docks ambush/.test(saltPlan), "the adventure arrives with its scenes, linked to the copied map, handout and fight");
  await dmTo(salt, "maps");
  await salt.getByRole("button", { name: /^docks/ }).click();
  const saltMap = salt.getByRole("group", { name: "docks, as you see it" });
  await eventually(async () => (await saltMap.locator(".map-surface > img").count()) === 6, "the copied map shows its picture, all six tiles");
  check(/0 of 66 squares revealed/.test(await salt.locator("main").innerText()), "with nothing revealed");
  check((await saltMap.getByRole("button", { name: /Wren|Bram/ }).count()) === 0, "and without the other campaign's party");
  const tokensBefore = await saltMap.locator(".token").count();
  await dmTo(salt, "play", "Fight");
  await playTab(salt, "Fight");
  await salt.getByRole("button", { name: "Run Docks ambush" }).click();
  await eventually(async () => (await salt.getByRole("group", { name: "docks, as you see it" }).locator(".token").count()) === tokensBefore + 3, "running the copied encounter puts its three creatures on the copied map");
  await shot(salt, "dm-copied-encounter");
  // The copied picture goes up on The Salt Road's own display, and the copied sound plays there.
  await playTab(salt, "Session");
  const saltTable = salt.getByRole("region", { name: "Table display" });
  check((await saltTable.getByRole("button", { name: "Back to the map" }).count()) === 0, "the copied picture arrives not on the display");
  const [saltDisplay] = await Promise.all([salt.waitForEvent("popup"), salt.getByRole("button", { name: "Open table display" }).click()]);
  saltDisplay.on("pageerror", (e) => errors.push(`Salt Road display: ${e.message}`));
  await saltDisplay.setViewportSize({ width: 1280, height: 720 });
  await saltDisplay.locator(".display-map .map-surface").waitFor();
  await saltTable.getByRole("button", { name: "Show docks on the display" }).click();
  await eventually(async () => saltDisplay.locator(".display-art img").evaluateAll((imgs) => imgs.length === 1 && imgs[0].naturalWidth > 0), "the copied picture goes up on The Salt Road's display, with its picture");
  await saltTable.getByRole("button", { name: "Back to the map" }).click();
  await saltDisplay.close();
  await playTab(salt, "Sound");
  const saltSound = salt.getByRole("region", { name: "Sound", exact: true });
  await saltSound.getByRole("button", { name: "Play rain on the docks" }).click();
  await eventually(async () => (await saltSound.getByRole("button", { name: "Stop rain on the docks" }).getAttribute("aria-pressed")) === "true", "the copied sound plays in The Salt Road");
  await saltSound.getByRole("button", { name: "Stop all" }).click();
  await eventually(async () => (await saltSound.getByRole("button", { name: "Play rain on the docks" }).count()) === 1, "and stops");
  await salt.close();

  const [vaultFile] = await Promise.all([bob.page.waitForEvent("download"), (async () => {
    await bob.page.goto(base);
    await bob.page.getByRole("button", { name: "Back up all characters" }).click();
  })()]);
  const vaultPath = join(SHOTS, "bob.mimicbox-backup");
  await vaultFile.saveAs(vaultPath);
  const phone = await device("Bob's new phone", { width: 390, height: 844 });
  await phone.page.goto(base);
  await phone.page.getByText("Your vault is empty").waitFor();
  const vaultChooser = phone.page.waitForEvent("filechooser");
  await phone.page.getByRole("button", { name: "Import a file" }).click();
  await (await vaultChooser).setFiles(vaultPath);
  await phone.page.getByText("Bram Hollis").first().waitFor();
  check(true, "a player's backup restores their characters on a new phone");
  await phone.context.close();

  // ----- A DM prepares with no connection at all -----
  const cabin = await device("DM, no connection", { width: 1280, height: 800 });
  const studioUrl = `${base}studio.html?relay=${encodeURIComponent(relayUrl)}`;
  await cabin.page.goto(studioUrl);
  await cabin.page.evaluate(() => navigator.serviceWorker.ready);
  await cabin.page.reload();
  check(await cabin.page.evaluate(() => !!navigator.serviceWorker.controller), "the studio installs itself for offline use");
  // The studio keeps the bestiary for play without internet once it has fetched it in the background.
  await eventually(
    async () => cabin.page.evaluate(async () => (await caches.keys()).includes("mimicbox-bestiary") && (await (await caches.open("mimicbox-bestiary")).keys()).length > 0),
    "and keeps the bestiary for later",
  );
  await eventually(
    async () =>
      cabin.page.evaluate(async () => {
        if (!(await caches.keys()).includes("mimicbox-pdf")) return false;
        const urls = (await (await caches.open("mimicbox-pdf")).keys()).map((r) => r.url);
        return [/pdfjsReader-/, /pdf\.worker/, /\/pdfjs\/jbig2\.wasm$/].every((x) => urls.some((u) => x.test(u)));
      }),
    "and the PDF reader for PDF handouts",
  );
  await cabin.context.setOffline(true);
  await cabin.page.reload();
  await cabin.page.getByLabel("Campaign name").fill("Snowbound");
  await cabin.page.getByRole("button", { name: "Create campaign" }).click();
  await cabin.page.getByRole("heading", { name: "Snowbound" }).waitFor();
  const cabinText = await cabin.page.locator("body").innerText();
  check(/You're offline\. Keep preparing/.test(cabinText), `offline, the studio says so and keeps working${/You're offline/.test(cabinText) ? "" : `: ${cabinText.slice(0, 200)}`}`);
  await dmTo(cabin.page, "world");
  const cabinWorld = cabin.page.getByRole("region", { name: "World" });
  const cabinEntry = cabin.page.getByRole("form", { name: "World entry" });
  await cabinWorld.getByRole("button", { name: "New place" }).click();
  await cabinEntry.getByLabel("Place name").fill("Hollow Keep");
  await cabinEntry.getByLabel("Paragraph 1").fill("A keep buried to its battlements in snow.");
  await cabinEntry.getByRole("button", { name: "Save place" }).click();
  await shot(cabin.page, "dm-offline");
  await cabin.page.waitForTimeout(500);
  await cabin.page.reload();
  await cabin.page.getByRole("heading", { name: "Snowbound" }).waitFor(); // the address keeps the campaign open
  await cabinWorld.getByRole("heading", { name: "Hollow Keep" }).waitFor();
  check(true, "the world prepared offline is still there after a reload");
  await dmTo(cabin.page, "handouts");
  await cabin.page.getByRole("button", { name: "Write a handout" }).click();
  await cabin.page.getByLabel("Title").fill("The keep's ledger");
  await cabin.page.getByLabel("Handout picture or PDF").setInputFiles(join(FIXTURES, "letter.pdf"));
  await cabin.page.getByRole("button", { name: "Replace PDF" }).waitFor({ timeout: 30000 });
  check(/Page 1 of 3/.test(await cabin.page.locator("form.handout-card").innerText()), "offline, a PDF still becomes handout pages");
  await cabin.page.getByRole("button", { name: "Save handout" }).click();
  await dmTo(cabin.page, "world");

  await cabin.context.setOffline(false);
  await dmTo(cabin.page, "players");
  await eventually(async () => (await cabin.page.getByRole("textbox", { name: "Invite link" }).count()) > 0, "back online, hosting starts and the invite link appears");
  await dmTo(cabin.page, "world");

  // ----- A player joins on the DM's network: codes swapped, no relay or other server -----
  // Chrome's offline emulation also blocks WebRTC, so it can't stand in for Wi-Fi without internet. Instead Dana's
  // phone is watched: after loading the app it must not contact anything, not even the relay.
  await cabinWorld.getByRole("button", { name: "Edit Hollow Keep" }).click();
  await cabinEntry.getByRole("checkbox", { name: "Players know about this place" }).check();
  await cabinEntry.getByRole("button", { name: "Shown to players" }).click().catch(() => undefined);
  await cabinEntry.getByRole("button", { name: "Save place" }).click();
  const dana = await device("Dana", { width: 390, height: 844 });
  await bringCharacter(dana.page, "wren.mimicbox-character");
  await dana.page.evaluate(() => navigator.serviceWorker.ready);
  await dana.page.reload();
  const contacted = [];
  dana.page.on("websocket", (ws) => contacted.push(ws.url()));
  dana.page.on("request", (r) => !r.url().startsWith(base) && !r.url().startsWith("data:") && contacted.push(r.url()));
  await dmTo(cabin.page, "players");
  await cabin.page.getByRole("button", { name: "Add a player without internet" }).click();
  const dmCode = await cabin.page.getByRole("textbox", { name: "Code for the player" }).inputValue();
  check(/^MB-LAN1\./.test(dmCode), `the DM's screen shows a code for the player (${dmCode.length} characters)`);
  await shot(cabin.page, "dm-lan-code");
  // The code as drawn on screen must be readable: decode a screenshot of it with the same library phones without
  // BarcodeDetector use.
  const qrPng = await cabin.page.getByRole("img", { name: "QR code for the player" }).screenshot();
  const pixels = await cabin.page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return { w: c.width, h: c.height, data: Array.from(ctx.getImageData(0, 0, c.width, c.height).data) };
  }, qrPng.toString("base64"));
  const qrRead = jsQR(Uint8ClampedArray.from(pixels.data), pixels.w, pixels.h);
  check(qrRead?.data === dmCode, "the QR code on screen reads back as the exact code");
  await dana.page.goto(`${base}#/join`);
  await dana.page.getByRole("button", { name: "Join on the DM's network" }).click();
  await dana.page.getByLabel("Code from the DM").fill(dmCode);
  await dana.page.getByRole("button", { name: "Read the code" }).click();
  await dana.page.getByRole("heading", { name: "Join Snowbound" }).waitFor();
  await dana.page.getByLabel("Your name at the table").fill("Dana");
  await dana.page.getByRole("button", { name: "Join the game" }).click();
  const danaReply = await dana.page.getByRole("textbox", { name: "Your reply" }).inputValue();
  check(/^MB-LAN1\./.test(danaReply), `Dana's phone makes a reply (${danaReply.length} characters)`);
  await shot(dana.page, "dana-lan-reply");
  await cabin.page.getByLabel("Player's reply").fill(danaReply);
  await cabin.page.getByRole("button", { name: "Connect" }).click();
  await eventually(async () => /#\/c\//.test(dana.page.url()) && /At Snowbound/.test(await dana.page.locator(".chip-table").innerText()), "the DM reads the reply and Dana's sheet connects").catch(async (e) => {
    const lanState = await cabin.page.getByRole("group", { name: "Add a player without internet" }).innerText().catch(() => "(no group)");
    const lanStatus = await cabin.page.locator("[role=status]").allInnerTexts().catch(() => []);
    throw new Error(`${e.message}. Dana at ${dana.page.url()}: ${(await dana.page.locator("main").innerText()).slice(0, 300)} | DM: ${lanState.slice(0, 200)} ${lanStatus.join(" / ")}`);
  });
  await eventually(async () => (await cabin.page.getByRole("article", { name: "Wren Ashdown" }).count()) > 0, "Dana's character joins the DM's party");
  await dana.page.getByRole("button", { name: "Journal" }).click();
  check(/Hollow Keep/.test(await dana.page.getByRole("dialog").innerText()), "and her journal gets the revealed place");
  await dana.page.keyboard.press("Escape");
  await dmTo(cabin.page, "handouts");
  await cabin.page.getByRole("button", { name: "Write a handout" }).click();
  await cabin.page.getByLabel("Title").fill("Map of the keep");
  await cabin.page.getByLabel("Handout picture").setInputFiles(join(FIXTURES, "docks.png"));
  await cabin.page.getByRole("button", { name: "Replace picture" }).waitFor();
  await cabin.page.getByRole("button", { name: "Save handout" }).click();
  await cabin.page.getByRole("article", { name: "Map of the keep" }).getByRole("button", { name: "Show to the party" }).click();
  await eventually(async () => (await dana.page.getByText("New handout: Map of the keep").count()) > 0, "a handout reaches Dana over the local link");
  await dana.page.locator(".chip-table").click();
  await dana.page.getByRole("dialog").getByText("Map of the keep").click();
  await eventually(async () => dana.page.getByRole("dialog").locator("img.handout-image").evaluateAll((imgs) => imgs.length === 1 && imgs[0].naturalWidth > 0), "with its picture, sent in frames");
  await shot(dana.page, "dana-lan-handout");
  await dana.page.keyboard.press("Escape");
  await shot(cabin.page, "dm-lan-party");
  check(contacted.length === 0, `Dana's phone contacted no relay or server${contacted.length ? `: ${contacted.join(", ")}` : ""}`);

  // ----- A co-DM joins on the DM's network: the same codes, their own kind, the co-DM key (ADR 0006, ADR 0009) -----
  {
    const ricky = await device("Ricky", { width: 1366, height: 900 });
    await ricky.page.goto(`${base}studio.html`);
    await ricky.page.evaluate(() => navigator.serviceWorker.ready);
    await ricky.page.reload();
    const rickyContacted = [];
    ricky.page.on("websocket", (ws) => rickyContacted.push(ws.url()));
    ricky.page.on("request", (r) => !r.url().startsWith(base) && !r.url().startsWith("data:") && rickyContacted.push(r.url()));
    await dmTo(cabin.page, "players");
    const cabinCoDm = cabin.page.getByRole("region", { name: "Co-DM" });
    await cabinCoDm.getByRole("button", { name: "Invite a co-DM" }).click();
    // A player's local code never makes anyone co-DM.
    await cabin.page.getByRole("button", { name: "Add a player without internet" }).click();
    const playerCode = await cabin.page.getByRole("textbox", { name: "Code for the player" }).inputValue();
    await cabin.page.getByRole("group", { name: "Add a player without internet" }).getByRole("button", { name: "Cancel" }).click();
    await ricky.page.getByRole("button", { name: "Help run a game on the DM's network" }).click();
    const rickyJoin = ricky.page.getByRole("region", { name: "Help run a game on the DM's network" });
    await rickyJoin.getByLabel("Co-DM code from the DM").fill(playerCode);
    await rickyJoin.getByRole("button", { name: "Read the code" }).click();
    await eventually(async () => /player's code: it doesn't make you co-DM/.test(await rickyJoin.innerText()), "a player's local code is refused as a co-DM code");
    await cabinCoDm.getByRole("button", { name: "Add a co-DM without internet" }).click();
    const coDmCode = await cabinCoDm.getByRole("textbox", { name: "Code for the co-DM" }).inputValue();
    check(/^MB-LAN1\./.test(coDmCode) && coDmCode !== playerCode, `the DM's Co-DM panel shows a co-DM code (${coDmCode.length} characters)`);
    check((await cabinCoDm.getByRole("img", { name: "QR code for the co-DM" }).locator("svg").count()) === 1, "shown as a QR code too");
    await shot(cabin.page, "dm-lan-co-dm-code");
    // And a co-DM code never seats a player.
    {
      const stranger = await device("Stranger", { width: 390, height: 844 });
      await stranger.page.goto(`${base}#/join`);
      await stranger.page.getByRole("button", { name: "Join on the DM's network" }).click();
      await stranger.page.getByLabel("Code from the DM").fill(coDmCode);
      await stranger.page.getByRole("button", { name: "Read the code" }).click();
      await eventually(async () => /co-DM code: it doesn't seat a player/.test(await text(stranger.page)), "the co-DM code doesn't seat a player");
      check((await stranger.page.getByRole("button", { name: "Join the game" }).count()) === 0, "and offers no way to join with it");
      await stranger.context.close();
    }
    await rickyJoin.getByLabel("Co-DM code from the DM").fill(coDmCode);
    await rickyJoin.getByRole("button", { name: "Read the code" }).click();
    await ricky.page.getByRole("heading", { name: "Help run Snowbound" }).waitFor();
    await ricky.page.getByLabel("Your name").fill("Ricky");
    await ricky.page.getByRole("button", { name: "Join as co-DM" }).click();
    const rickyReply = await ricky.page.getByRole("textbox", { name: "Your reply" }).inputValue();
    check(/^MB-LAN1\./.test(rickyReply), `Ricky's studio makes a reply (${rickyReply.length} characters)`);
    await shot(ricky.page, "co-dm-lan-reply");
    // The players' flow refuses a co-DM's reply.
    await cabin.page.getByRole("button", { name: "Add a player without internet" }).click();
    await cabin.page.getByLabel("Player's reply").fill(rickyReply);
    await cabin.page.getByRole("group", { name: "Add a player without internet" }).getByRole("button", { name: "Connect" }).click();
    await eventually(async () => /co-DM's reply/.test(await cabin.page.getByRole("group", { name: "Add a player without internet" }).innerText()), "the players' flow refuses a co-DM's reply");
    await cabin.page.getByRole("group", { name: "Add a player without internet" }).getByRole("button", { name: "Cancel" }).click();
    await cabinCoDm.getByLabel("Co-DM's reply").fill(rickyReply);
    await cabinCoDm.getByRole("button", { name: "Connect" }).click();
    await eventually(async () => /Snowbound[\s\S]*Co-DM, hosted by the DM/.test(await ricky.page.locator(".studio-bar").innerText()), "the DM reads the reply and Ricky's studio is co-DM of Snowbound");
    await eventually(async () => /Ricky\s*Here/.test(await cabinCoDm.innerText()), "the DM sees Ricky connected, under Co-DM");
    check((await ricky.page.getByRole("navigation", { name: "Prepare" }).count()) === 0, "with Play only, as online");
    // Ricky runs a turn of combat; the DM's studio and Dana's sheet follow.
    await ricky.page.getByRole("button", { name: "Start combat" }).click();
    await ricky.page.getByRole("region", { name: "Combat" }).getByRole("button", { name: "First turn" }).click();
    await dmTo(cabin.page, "play", "Fight");
    const cabinCurrent = async () => {
      const li = cabin.page.getByRole("list", { name: "Initiative order" }).locator('li[aria-current="true"]');
      return (await li.count()) ? li.innerText() : "";
    };
    await eventually(async () => /Wren Ashdown/.test(await cabinCurrent()), "Ricky starts the fight and runs the first turn over the local link: the DM's turn order follows");
    await eventually(async () => (await dana.page.locator(".combat-banner").count()) > 0, "and Dana's sheet shows the fight");
    await playTab(ricky.page, "Chat");
    await ricky.page.getByLabel("For", { exact: true }).fill("Wolves nearby");
    await ricky.page.getByRole("button", { name: "Roll in secret" }).click();
    await playTab(cabin.page, "Chat");
    await eventually(async () => /Co-DM \(Ricky\): Wolves nearby/.test(await cabin.page.getByRole("list", { name: "Chat and rolls" }).innerText()), "Ricky's secret roll lands in the DM's log");
    await shot(ricky.page, "co-dm-lan-play");
    check(rickyContacted.length === 0, `Ricky's studio contacted no relay or server${rickyContacted.length ? `: ${rickyContacted.join(", ")}` : ""}`);
    await playTab(cabin.page, "Fight");
    await cabin.page.getByRole("region", { name: "Combat" }).getByRole("button", { name: "End combat" }).click();
    await cabin.page.getByRole("button", { name: "End combat" }).first().click();
    // Ending co-DM access ends the local connection too.
    await dmTo(cabin.page, "players");
    await cabinCoDm.getByRole("button", { name: "End co-DM access" }).click();
    await cabinCoDm.getByRole("button", { name: "End co-DM access now" }).click();
    await eventually(async () => /You're no longer co-DM of Snowbound/.test(await ricky.page.locator("body").innerText()), "the DM ends co-DM access and Ricky is told at once, on the local link");
    check(!/Wren|Wolves|Round/.test(await ricky.page.locator("body").innerText()), "with nothing of the game left on his screen");
    await ricky.context.close();
  }

  // ----- A hex grid: fog painted around one revealed hex -----
  await dmTo(cabin.page, "maps");
  const hexChooser = cabin.page.waitForEvent("filechooser");
  await cabin.page.getByRole("button", { name: "Add a map" }).click();
  await (await hexChooser).setFiles(join(FIXTURES, "docks.png"));
  await cabin.page.getByRole("button", { name: /^docks/ }).waitFor({ timeout: 20000 });
  await cabin.page.getByText("Grid", { exact: true }).click();
  await cabin.page.getByLabel("Grid shape").selectOption("hex-rows");
  await cabin.page.getByLabel("Hex width (px)").fill("100");
  await cabin.page.getByRole("button", { name: "Apply grid" }).click();
  await cabin.page.getByRole("button", { name: "Reveal hexes" }).click();
  const hexSurface = cabin.page.getByRole("group", { name: "docks, as you see it" }).locator(".map-surface");
  await hexSurface.scrollIntoViewIfNeeded();
  const hb = await hexSurface.boundingBox();
  const hk = hb.width / 1100;
  // Hex (1, 1): odd rows sit half a hex right, so its centre is at (200, 144) on a 100-pixel grid.
  await cabin.page.mouse.click(hb.x + 200 * hk, hb.y + 144 * hk);
  await eventually(async () => /1 of \d+ hexes revealed/.test(await cabin.page.locator("body").innerText()), "the DM switches a map to hexes and reveals one hex");
  await cabin.page.getByRole("button", { name: "Show this map to players" }).click();
  await shot(cabin.page, "dm-hex-map");
  await openTable(dana.page);
  const danaMap = dana.page.getByRole("group", { name: "docks, the parts you can see" });
  await eventually(async () => (await danaMap.locator(".map-surface > img").count()) === 1, "Dana receives the one tile holding that hex");
  const danaPixel = (x, y) =>
    danaMap.locator(".map-surface > img").evaluate(
      async (img, [px, py]) => {
        await img.decode();
        const c = Object.assign(document.createElement("canvas"), { width: img.naturalWidth, height: img.naturalHeight });
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        return Array.from(ctx.getImageData(px, py, 1, 1).data.slice(0, 3));
      },
      [x, y],
    );
  const dark = ([r, g, b]) => r < 40 && g < 30 && b < 40;
  check(!dark(await danaPixel(200, 144)), "the revealed hex keeps its pixels");
  check(dark(await danaPixel(305, 305)) && dark(await danaPixel(200, 40)) && dark(await danaPixel(110, 144)), "the red secret square, the hex above and the hex beside it are painted over");
  await shot(dana.page, "dana-hex-map");
  await openSheet(dana.page);

  // ----- No grid: straight-line measuring -----
  await cabin.page.getByLabel("Grid shape").selectOption("none");
  await cabin.page.getByLabel("Pixels per 5 feet").fill("100");
  await cabin.page.getByRole("button", { name: "Apply grid" }).click();
  await cabin.page.getByRole("button", { name: "Measure" }).click();
  await hexSurface.scrollIntoViewIfNeeded();
  const nb = await hexSurface.boundingBox();
  const nk = nb.width / 1100;
  await cabin.page.mouse.move(nb.x + 100 * nk, nb.y + 100 * nk);
  await cabin.page.mouse.down();
  await cabin.page.mouse.move(nb.x + 400 * nk, nb.y + 500 * nk, { steps: 6 });
  await cabin.page.mouse.up();
  await eventually(async () => (await cabin.page.locator(".ruler-label").innerText()).trim() === "25 ft", "with no grid, the ruler measures a straight line: 300 by 400 pixels is 25 feet");
  check((await cabin.page.getByRole("group", { name: "docks, as you see it" }).locator(".map-overlay > path:not(.fog):not(.darkness), .map-overlay pattern").count()) === 0, "and no grid lines are drawn");
  await dana.context.close();

  await cabin.context.close();

  // ----- Linking a player's two devices: characters swapped directly, the newer copy kept -----
  // The phone has Wren (changed since the laptop last saw her) and Bram; the laptop has the older Wren and Ilsa.
  const wrenFile = JSON.parse(readFileSync(join(FIXTURES, "wren.mimicbox-character"), "utf8"));
  const bramFile = JSON.parse(readFileSync(join(FIXTURES, "bram.mimicbox-character"), "utf8"));
  const newerWren = { ...wrenFile, character: { ...wrenFile.character, updatedAt: "2026-11-27T10:00:00.000Z", state: { ...wrenFile.character.state, hp: 5 } } };
  const ilsa = { ...bramFile, character: { ...bramFile.character, id: "e2e-ilsa-marr", name: "Ilsa Marr", updatedAt: "2026-11-25T08:00:00.000Z" } };
  const asFile = (name, doc) => ({ name: `${name}.mimicbox-character`, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(doc)) });
  // Wi-Fi with no internet: the app reads navigator.onLine. Chrome's own offline mode would block WebRTC too.
  const linkDevice = async (name, viewport) => {
    const d = await device(name, viewport);
    await d.context.addInitScript(() => Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: () => localStorage.getItem("e2e-offline") !== "1" }));
    await d.page.goto(`${base}?relay=${encodeURIComponent(relayUrl)}`);
    await d.page.getByText("Your vault is empty").waitFor();
    return d;
  };
  const importInto = async (page, files) => {
    for (const f of files) {
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Import a file" }).click();
      await (await chooser).setFiles(f);
      await page.getByText(`Imported ${JSON.parse(f.buffer).character.name}`).waitFor();
    }
  };
  const vaultOf = (page) =>
    page.evaluate(
      () =>
        new Promise((done) => {
          const req = indexedDB.open("mimicbox");
          req.onsuccess = () => {
            const all = req.result.transaction("characters").objectStore("characters").getAll();
            all.onsuccess = () => done(Object.fromEntries(all.result.map((e) => [e.doc.name, { updatedAt: e.doc.updatedAt, hp: e.doc.state.hp }])));
          };
        }),
    );
  const summaryOf = (page) => page.getByRole("list", { name: "What changed on this device" }).innerText();
  const pocket = await linkDevice("Pocket", { width: 390, height: 844 });
  const desk = await linkDevice("Desk", { width: 1366, height: 900 });
  await importInto(pocket.page, [asFile("wren", newerWren), asFile("bram", bramFile)]);
  await importInto(desk.page, [asFile("wren", wrenFile), asFile("ilsa", ilsa)]);
  for (const d of [pocket, desk]) {
    await d.page.evaluate(() => localStorage.setItem("e2e-offline", "1"));
    await d.page.reload();
    await d.page.getByRole("button", { name: "Link another device" }).click();
    await d.page.getByRole("heading", { name: "Link another device" }).waitFor();
  }
  const linkContacted = [];
  for (const d of [pocket, desk]) {
    d.page.on("websocket", (ws) => linkContacted.push(ws.url()));
    d.page.on("request", (r) => !r.url().startsWith(base) && !r.url().startsWith("data:") && linkContacted.push(r.url()));
  }
  await shot(pocket.page, "link-start-phone");
  await shot(desk.page, "link-start-wide");
  await pocket.page.getByRole("button", { name: "Show a code on this device" }).click();
  const pocketCode = await pocket.page.getByRole("textbox", { name: "Code for your other device" }).inputValue();
  check(/^MB-LINK1\./.test(pocketCode), `with no internet, the phone shows a linking code (${pocketCode.length} characters)`);
  check(/This device is offline/.test(await text(pocket.page)), "and says both devices need the same Wi-Fi");
  await shot(pocket.page, "link-code-phone");
  await desk.page.getByLabel("Code from your other device").fill("MB-LAN1.abc");
  await desk.page.getByRole("button", { name: "Read the code" }).click();
  await desk.page.getByText("That's a code for joining a DM's game").waitFor();
  check(true, "a DM's join code is turned away with a plain message");
  await desk.page.getByLabel("Code from your other device").fill(pocketCode);
  await desk.page.getByRole("button", { name: "Read the code" }).click();
  const deskReply = await desk.page.getByRole("textbox", { name: "Your reply" }).inputValue();
  check(/^MB-LINK1\./.test(deskReply), `the laptop reads it and makes a reply (${deskReply.length} characters)`);
  await shot(desk.page, "link-reply-wide");
  await pocket.page.getByLabel("Reply from your other device").fill(deskReply);
  await pocket.page.getByRole("button", { name: "Connect" }).click();
  // A direct link on the same machine can take a while when other browsers are busy: give it time, and say how long.
  // On its own this links in well under a second (25 runs in a row); it once failed late in this long run. If it
  // happens again, show what each device says, so the cause can be found.
  const linking = Date.now();
  try {
    for (const d of [pocket, desk]) await d.page.getByRole("heading", { name: "Devices linked" }).waitFor({ timeout: 60000 });
  } catch (e) {
    for (const [name, d] of [["phone", pocket], ["laptop", desk]]) console.error(`${name} shows: ${(await d.page.locator("main").innerText()).replace(/\n+/g, " | ").slice(0, 600)}`);
    throw e;
  }
  check(true, `the phone reads the reply and the devices link over the local network (${((Date.now() - linking) / 1000).toFixed(1)} s)`);
  const pocketSummary = await summaryOf(pocket.page);
  const deskSummary = await summaryOf(desk.page);
  check(/Added Ilsa Marr\./.test(pocketSummary) && /Kept this device's copy of Wren Ashdown, because it is newer/.test(pocketSummary), `the phone adds Ilsa and keeps its newer Wren (${pocketSummary.replace(/\n/g, " ")})`);
  check(/Added Bram Hollis\./.test(deskSummary) && /Updated Wren Ashdown to the newer copy/.test(deskSummary), `the laptop adds Bram and takes the newer Wren (${deskSummary.replace(/\n/g, " ")})`);
  check(/now has 3 characters/.test(await text(pocket.page)) && /now has 3 characters/.test(await text(desk.page)), "both say they now have 3 characters");
  await eventually(async () => /other device has this device's characters too/.test(await text(pocket.page)) && /other device has this device's characters too/.test(await text(desk.page)), "and both confirm the other side got theirs");
  await shot(pocket.page, "link-done-phone");
  await shot(desk.page, "link-done-wide");
  const pocketVault = await vaultOf(pocket.page);
  const deskVault = await vaultOf(desk.page);
  check(JSON.stringify(Object.keys(pocketVault).sort()) === JSON.stringify(["Bram Hollis", "Ilsa Marr", "Wren Ashdown"]) && JSON.stringify(pocketVault) === JSON.stringify(Object.fromEntries(Object.keys(pocketVault).map((k) => [k, deskVault[k]]))), "both vaults hold the same three characters");
  check(deskVault["Wren Ashdown"].hp === 5 && deskVault["Wren Ashdown"].updatedAt === "2026-11-27T10:00:00.000Z", "the laptop's Wren is now the newer copy");
  check(linkContacted.length === 0, `neither device contacted a relay or server${linkContacted.length ? `: ${linkContacted.join(", ")}` : ""}`);
  await desk.page.getByRole("button", { name: "Back to the vault" }).last().click();
  await desk.page.getByRole("button", { name: "Deleted characters" }).click();
  check(/Wren Ashdown/.test(await text(desk.page)), "the laptop's older Wren waits in Deleted characters");

  // Online, across networks: the laptop shows a code, the phone reads it, and no reply is needed.
  await desk.page.getByRole("button", { name: /Ilsa Marr/ }).click();
  await desk.page.locator(".hp-vital").click();
  await desk.page.getByLabel("Amount").fill("3");
  await desk.page.getByRole("button", { name: "Take damage", exact: true }).click();
  await desk.page.keyboard.press("Escape");
  await desk.page.waitForTimeout(700); // autosave
  for (const d of [pocket, desk]) {
    await d.page.evaluate(() => localStorage.removeItem("e2e-offline"));
    await d.page.goto(`${base}?relay=${encodeURIComponent(relayUrl)}#/`);
    await d.page.getByRole("button", { name: "Link another device" }).click();
    await d.page.getByRole("heading", { name: "Link another device" }).waitFor();
  }
  await desk.page.getByRole("button", { name: "Show a code on this device" }).click();
  const deskCode = await desk.page.getByRole("textbox", { name: "Code for your other device" }).inputValue();
  check(/No internet\?/.test(await text(desk.page)), "online, the code works across networks and the reply is only for no internet");
  await shot(desk.page, "link-code-wide");
  const deskQr = await desk.page.getByRole("img", { name: "QR code for your other device" }).screenshot();
  const deskPixels = await desk.page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return { w: c.width, h: c.height, data: Array.from(ctx.getImageData(0, 0, c.width, c.height).data) };
  }, deskQr.toString("base64"));
  check(jsQR(Uint8ClampedArray.from(deskPixels.data), deskPixels.w, deskPixels.h)?.data === deskCode, `the linking QR code on screen reads back as the exact code (${deskCode.length} characters, ${deskPixels.w} pixels)`);
  await pocket.page.getByLabel("Code from your other device").fill(deskCode);
  await pocket.page.getByRole("button", { name: "Read the code" }).click();
  await shot(pocket.page, "link-reply-phone");
  const relayed = Date.now();
  for (const d of [pocket, desk]) await d.page.getByRole("heading", { name: "Devices linked" }).waitFor({ timeout: 60000 });
  check(true, `the devices link through the relay with no reply scanned (${((Date.now() - relayed) / 1000).toFixed(1)} s)`);
  const onlineSummary = await summaryOf(pocket.page);
  check(/Updated Ilsa Marr to the newer copy/.test(onlineSummary) && /Wren Ashdown and Bram Hollis were already the same|Bram Hollis and Wren Ashdown were already the same/.test(onlineSummary), `the phone takes the newer Ilsa and leaves the rest (${onlineSummary.replace(/\n/g, " ")})`);
  check(/Kept this device's copy of Ilsa Marr/.test(await summaryOf(desk.page)), "and the laptop keeps its own, newer Ilsa");
  check((await vaultOf(pocket.page))["Ilsa Marr"].hp === (await vaultOf(desk.page))["Ilsa Marr"].hp, "Ilsa's damage reached the phone");
  await pocket.context.close();
  await desk.context.close();

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  console.log(`\nAll table checks passed. Screenshots in ${SHOTS}`);
} catch (e) {
  await Promise.all([shot(dm.page, "failure-dm"), shot(alice.page, "failure-alice"), shot(bob.page, "failure-bob")].map((p) => p.catch(() => {})));
  console.error(`\n${e.message}`);
  if (errors.length) console.error(`Console errors: ${errors.join(" | ")}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  await relay.close();
  server.close();
}
