#!/usr/bin/env node
/**
 * End-to-end check of the Phase 1 character sheet on a phone-sized screen, against the production build.
 *
 *   pnpm --filter @mimicbox/companion build && node tests/e2e/character-sheet.mjs
 *
 * Uses an installed Chrome (CHROME_PATH, default /usr/bin/google-chrome). Screenshots go to tests/e2e/screenshots/.
 * Exits non-zero on the first failed check.
 */
import { createServer } from "node:http";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright-core";
import sharp from "sharp";

const DIST = resolve("apps/companion/dist");
const SHOTS = resolve("tests/e2e/screenshots");
mkdirSync(SHOTS, { recursive: true });
if (!existsSync(join(DIST, "index.html"))) {
  console.error("Build the app first: pnpm --filter @mimicbox/companion build");
  process.exit(1);
}

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".webmanifest": "application/manifest+json", ".map": "application/json" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = join(DIST, path === "/" ? "index.html" : path);
  if (!file.startsWith(DIST) || !existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

let step = 0;
const shot = async (name) => page.screenshot({ path: join(SHOTS, `${String(++step).padStart(2, "0")}-${name}.png`), fullPage: false });
const check = (cond, message) => {
  if (!cond) throw new Error(`Check failed: ${message}`);
  console.log(`  ok  ${message}`);
};
const tap = (role, name, opts = {}) => page.getByRole(role, { name, exact: true, ...opts }).first().click();

try {
  await page.goto(base);
  await page.getByText("Your vault is empty").waitFor();
  await shot("vault-empty");
  check(true, "empty vault invites you to build a character");

  await tap("button", "Build a character");
  // 1. Class
  await page.getByRole("button", { name: /^Rogue/ }).click();
  await page.getByText("Sneak Attack").first().waitFor();
  check(!(await page.locator(".builder-summary").isVisible()), "a phone keeps the builder to one column, with no summary beside it");
  await shot("builder-class");
  await page.getByRole("button", { name: /^Next: Species/ }).click();
  // 2. Species: Wood Elf, Wisdom, Perception -> we pick Survival to avoid clashing with class skills.
  await page.getByRole("button", { name: /^Elf/ }).click();
  await page.getByRole("button", { name: /^Wood Elf/ }).click();
  await page.getByRole("group", { name: "Spellcasting ability" }).getByRole("button", { name: "Wisdom" }).click();
  await page.getByRole("group", { name: "Species skill" }).getByRole("button", { name: "Survival" }).click();
  await shot("builder-species");
  await page.getByRole("button", { name: /^Next: Background/ }).click();
  // 3. Background: Criminal, +2 Dex +1 Con
  await page.getByRole("button", { name: /^Criminal/ }).click();
  await page.getByRole("group", { name: "Plus two" }).getByRole("button", { name: "Dexterity" }).click();
  await page.getByRole("group", { name: "Plus one" }).getByRole("button", { name: "Constitution" }).click();
  await shot("builder-background");
  await page.getByRole("button", { name: /^Next: Abilities/ }).click();
  // 4. Abilities: point buy 8/15/14/10/13/12
  await tap("button", "Point buy");
  const raise = async (ability, times) => {
    for (let i = 0; i < times; i++) await page.getByRole("button", { name: `Raise ${ability}` }).click();
  };
  await raise("Dexterity", 7);
  await raise("Constitution", 6);
  await raise("Intelligence", 2);
  await raise("Wisdom", 5);
  await raise("Charisma", 4);
  await page.getByText("0 of 27 points left").waitFor();
  check(true, "point buy spends exactly 27 points");
  await shot("builder-abilities");
  await page.getByRole("button", { name: /^Next: Class options/ }).click();
  // 5. Class options
  const classSkills = page.getByRole("group", { name: "Class skills" });
  for (const s of ["Acrobatics", "Insight", "Investigation", "Perception"]) await classSkills.getByRole("button", { name: s }).click();
  const expertise = page.getByRole("group", { name: "Expertise" });
  for (const s of ["Stealth", "Sleight of Hand"]) await expertise.getByRole("button", { name: s }).click();
  const mastery = page.getByRole("group", { name: "Weapon Mastery" });
  await mastery.getByRole("button", { name: /^Shortsword/ }).click();
  await mastery.getByRole("button", { name: /^Shortbow/ }).click();
  await shot("builder-class-options");
  await page.getByRole("button", { name: /^Next: Equipment/ }).click();
  // 6. Equipment
  await page.getByRole("button", { name: /^Option A.*Leather Armor/ }).click();
  await page.getByRole("button", { name: /^Option A.*Crowbar/ }).click();
  await shot("builder-equipment");
  await page.getByRole("button", { name: /^Next: Name and finish/ }).click();
  // 7. Details
  await page.getByLabel("Character name").fill("Wren Ashdown");
  await page.getByText("Every choice is made.").waitFor();
  check(true, "builder reports no open choices");
  await shot("builder-finish");
  await tap("button", "Save to vault");

  // Sheet
  await page.getByRole("heading", { name: "Wren Ashdown" }).waitFor();
  await shot("sheet-actions");
  const vitals = await page.locator(".vitals").innerText();
  check(/10\s*\/\s*10/.test(vitals), "HP is 10 of 10 (d8 8 + Con 2)");
  check(/AC\s*14/.test(vitals), "AC is 14 (Leather 11 + Dex 3)");
  check(/\+5/.test(vitals), "Initiative is +5 (Dex 3 + Alert 2)");
  check(/35/.test(vitals), "Speed is 35 (Wood Elf)");
  const actions = await page.locator("main").innerText();
  check(/Shortsword/.test(actions) && /1d6\+3/.test(actions), "Shortsword attack shows 1d6+3 damage");
  check(/Sneak Attack: \+1d6/.test(actions), "Sneak Attack note shows 1d6");

  // Roll an attack, then damage.
  await page.locator(".attack", { hasText: "Shortsword" }).getByRole("button", { name: /Hit/ }).click();
  await page.locator(".roll-result .total").waitFor();
  await page.waitForTimeout(300);
  await shot("roll-attack");
  const total = Number(await page.locator(".roll-result .total").innerText());
  check(total >= 6 && total <= 25, `attack roll total ${total} is within 1d20+5`);
  await page.getByRole("button", { name: /damage$/i }).first().click();
  await page.waitForTimeout(150);
  const dmg = Number(await page.locator(".roll-result .total").innerText());
  check(dmg >= 4 && dmg <= 24, `damage total ${dmg} is within 1d6+3 (or doubled dice on a crit)`);
  await page.keyboard.press("Escape");

  // Skills tab
  await tap("button", "Skills");
  await shot("sheet-skills");
  const stealth = await page.locator(".roll-row", { hasText: /^Stealth/ }).locator(".num").innerText();
  check(stealth === "+7", "Stealth is +7 with Expertise");
  const passive = await page.locator(".spread", { hasText: "Passive Perception" }).innerText();
  check(/13/.test(passive), "Passive Perception is 13");

  // Take damage, then reload and check it was saved on the device.
  await page.locator(".hp-vital").click();
  await page.getByLabel("Amount").fill("4");
  await tap("button", "Take damage");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(700); // autosave delay
  await page.reload();
  await page.getByRole("heading", { name: "Wren Ashdown" }).waitFor();
  check(/6\s*\/\s*10/.test(await page.locator(".vitals").innerText()), "damage survives a reload (6 of 10 HP)");

  // Spells tab shows Druidcraft from Wood Elf.
  await tap("button", "Spells");
  await page.getByText("Druidcraft").waitFor();
  await shot("sheet-spells");
  check(true, "Wood Elf Druidcraft appears under always prepared");

  // Gear and Notes
  await tap("button", "Gear");
  await shot("sheet-gear");
  check(/Thieves' Tools/.test(await page.locator("main").innerText()), "starting equipment is in the inventory");
  await tap("button", "Notes");
  await shot("sheet-notes");

  // Level up to 2: Cunning Action, HP 10 -> 17 (avg 5 + Con 2).
  await tap("button", "Level up");
  await page.getByRole("button", { name: "Reach level 2" }).click();
  await page.waitForTimeout(200);
  check(/13\s*\/\s*17/.test(await page.locator(".vitals").innerText()), "level 2 raises max HP to 17 and current HP by 7");

  // Level up to 3: the subclass choice appears under To do and clears once made.
  await tap("button", "Level up");
  await page.getByRole("button", { name: "Reach level 3" }).click();
  await page.getByRole("heading", { name: "To do" }).waitFor();
  check(/Choose your Rogue subclass/.test(await page.locator("main").innerText()), "level 3 asks for a subclass");
  await shot("sheet-todo-subclass");
  await page.getByRole("button", { name: "Choose", exact: true }).first().click();
  await page.waitForTimeout(200);
  check((await page.getByRole("heading", { name: "To do" }).count()) === 0, "choosing Thief clears the To do list");
  check(/Rogue 3 \(Thief\)/.test(await page.locator(".sheet-top").innerText()), "header shows Rogue 3 (Thief)");

  // Dice pad
  await page.getByRole("button", { name: "Roll dice" }).click();
  await page.getByLabel("Any roll, such as 2d6+3 or 4d6dl1").fill("4d6dl1");
  await page.getByRole("button", { name: "Roll", exact: true }).click();
  await page.waitForTimeout(300);
  const statRoll = Number(await page.locator(".roll-result .total").innerText());
  check(statRoll >= 3 && statRoll <= 18, `custom roll 4d6dl1 gave ${statRoll}`);
  await shot("roll-custom");
  await page.keyboard.press("Escape");

  // 3D dice, on by default: the roll tumbles over the screen, settles, then the same result display shows.
  const tumble = page.locator(".dice-tumble");
  const rollD20 = async () => {
    await page.getByRole("button", { name: "Roll dice" }).click();
    await page.getByRole("button", { name: "d20", exact: true }).click();
  };
  await rollD20();
  await tumble.locator("canvas").waitFor({ state: "visible" });
  check((await page.locator(".roll-result").count()) === 0, "3D dice: a roll tumbles on a canvas, with the result held back");
  await page.waitForTimeout(400);
  // The dark scrim dims the sheet beneath; only the lit ivory dice are this bright.
  const { data } = await sharp(await page.screenshot({ timeout: 3000 })).raw().toBuffer({ resolveWithObject: true });
  let bright = 0;
  for (let i = 0; i < data.length; i += 3) if (data[i] + data[i + 1] + data[i + 2] > 480) bright++;
  check(bright > 400, `the dice are drawn on the canvas (${bright} bright pixels)`);
  await shot("dice-3d");
  await page.locator(".roll-result .total").waitFor();
  check((await tumble.count()) === 0, "the dice clear away by themselves and the result shows");
  const tumbled = Number(await page.locator(".roll-result .total").innerText());
  const tumbledBreakdown = await page.locator(".roll-result .breakdown").innerText();
  check(tumbled >= 1 && tumbled <= 20 && tumbledBreakdown === `1d20: [${tumbled}] = ${tumbled}`, `the result display is the same as before (${tumbledBreakdown})`);
  await page.getByRole("button", { name: "History", exact: true }).click();
  check(new RegExp(`^${tumbled}\\b`).test(await page.getByRole("list", { name: "Your rolls" }).locator("li").first().innerText()), "and the roll is in the history");
  await page.keyboard.press("Escape");
  // A tap skips straight to the result.
  await rollD20();
  await tumble.locator("canvas").waitFor({ state: "visible" });
  const tapped = Date.now();
  await tumble.dispatchEvent("pointerdown"); // no wait for "stable": a slow machine renders the dice in few frames
  await page.locator(".roll-result .total").waitFor({ timeout: 1000 });
  check((await tumble.count()) === 0, `a tap skips the dice to the result (${Date.now() - tapped} ms)`);
  await page.keyboard.press("Escape");
  // A percentile roll shows the 00 die and a d10.
  await page.getByRole("button", { name: "Roll dice" }).click();
  await page.getByRole("button", { name: "d100", exact: true }).click();
  await tumble.locator("canvas").waitFor({ state: "visible" });
  await page.waitForTimeout(900);
  await shot("dice-3d-percentile");
  await page.locator(".roll-result .total").waitFor();
  await page.keyboard.press("Escape");
  // Reduced motion: no dice, the result straight away.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await rollD20();
  await page.locator(".roll-result .total").waitFor({ timeout: 500 });
  check((await tumble.count()) === 0, "with reduced motion the result shows at once, with no dice");
  await page.keyboard.press("Escape");
  await page.emulateMedia({ reducedMotion: null });

  // Back to the vault: the character is listed.
  await page.getByRole("button", { name: "Back to the vault" }).click();
  await page.getByText("Rogue 3 (Thief), Elf (Wood Elf)").waitFor();
  await shot("vault-with-character");
  check(true, "vault lists the character with class and species");

  // Theme: dark by default, light for a bright room, remembered on this device.
  const themeOf = () => page.evaluate(() => document.documentElement.dataset.theme);
  check((await themeOf()) === "dark", "the sheet starts in the dark theme");
  await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Light" }).click();
  check((await themeOf()) === "light", "Light switches the theme");
  await page.reload();
  await page.getByText("Rogue 3 (Thief), Elf (Wood Elf)").waitFor();
  check((await themeOf()) === "light", "and it is remembered after a reload");
  await page.getByText("Rogue 3 (Thief), Elf (Wood Elf)").click();
  await page.getByRole("button", { name: "Back to the vault" }).waitFor();
  await shot("sheet-light");
  await page.getByRole("button", { name: "Back to the vault" }).click();
  await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" }).click();
  check((await themeOf()) === "dark", "Dark switches back");

  // Dice settings, for this device: colours and whether 3D dice show.
  await tap("button", "Dice settings");
  const diceColours = page.getByRole("group", { name: "Dice colours" });
  check((await diceColours.getByRole("button", { name: "Ivory" }).getAttribute("aria-pressed")) === "true", "dice start ivory with black numbers");
  await diceColours.getByRole("button", { name: "Ruby" }).click();
  check((await page.getByLabel("Die colour").inputValue()) === "#9e1b34", "Ruby sets the die colour");
  await page.getByLabel("Number colour").fill("#33ff66");
  check((await diceColours.locator('[aria-pressed="true"]').count()) === 0 && (await page.getByText("Your own colours").isVisible()), "a custom number colour leaves the presets");
  await shot("dice-settings");
  await page.getByLabel("Show 3D dice").uncheck();
  await page.keyboard.press("Escape");
  await page.reload();
  await page.getByText("Rogue 3 (Thief), Elf (Wood Elf)").click();
  await page.getByRole("button", { name: "Roll dice" }).click();
  await page.getByRole("button", { name: "d6", exact: true }).click();
  await page.locator(".roll-result .total").waitFor({ timeout: 500 });
  check((await page.locator(".dice-tumble").count()) === 0, "with Show 3D dice off, rolls show the result at once (remembered after a reload)");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Back to the vault" }).click();
  await tap("button", "Dice settings");
  await page.getByLabel("Show 3D dice").check();
  await page.getByRole("group", { name: "Dice colours" }).getByRole("button", { name: "Ivory" }).click();
  await page.keyboard.press("Escape");

  // ----- A spellcaster: Human Wizard (Sage), standard array -----
  await tap("button", "Build a character");
  await page.getByRole("button", { name: /^Wizard/ }).click();
  await page.getByRole("button", { name: /^Next: Species/ }).click();
  await page.getByRole("button", { name: /^Human/ }).click();
  await page.getByRole("group", { name: "Species skill" }).getByRole("button", { name: "Perception" }).click();
  await page.getByRole("group", { name: "Origin feat" }).getByRole("button", { name: "Skilled" }).click();
  const skilled = page.getByRole("group", { name: "Skilled feat skills" });
  for (const sk of ["Athletics", "Stealth", "Insight"]) await skilled.getByRole("button", { name: sk }).click();
  await page.getByRole("button", { name: /^Next: Background/ }).click();
  await page.getByRole("button", { name: /^Sage/ }).click();
  await page.getByRole("group", { name: "Plus two" }).getByRole("button", { name: "Intelligence" }).click();
  await page.getByRole("group", { name: "Plus one" }).getByRole("button", { name: "Constitution" }).click();
  await page.getByRole("button", { name: /^Next: Abilities/ }).click();
  // Standard array: put 15 in Intelligence by swapping with Strength.
  await page.getByLabel("Intelligence", { exact: true }).selectOption("15");
  await page.getByRole("button", { name: /^Next: Class options/ }).click();
  const wizSkills = page.getByRole("group", { name: "Class skills" });
  check(await wizSkills.getByRole("button", { name: "Arcana" }).isDisabled(), "Arcana is unavailable because the Sage already grants it");
  await wizSkills.getByRole("button", { name: "Investigation" }).click();
  await wizSkills.getByRole("button", { name: "Medicine" }).click();
  await page.getByRole("button", { name: /^Next: Equipment/ }).click();
  await page.getByRole("button", { name: /^Option A.*Spellbook/ }).click();
  await page.getByRole("button", { name: /^Option A.*Calligrapher/ }).click();
  await page.getByRole("button", { name: /^Next: Spells/ }).click();
  const pick = async (section, n) => {
    // The innermost section holding that heading (the Magic Initiate panel is itself a section).
    const block = page.locator("section", { has: page.getByRole("heading", { name: section, exact: true }) }).last();
    for (let i = 0; i < n; i++) await block.getByRole("button", { name: "Choose", exact: true }).first().click();
  };
  await page.getByRole("heading", { name: "Wizard cantrips" }).waitFor();
  await pick("Wizard cantrips", 3);
  await pick("Prepared Wizard spells", 4);
  await page.getByRole("button", { name: "Intelligence", exact: true }).click();
  const known = page.locator("section", { has: page.getByRole("heading", { name: "Two cantrips", exact: true }) }).last().getByRole("button", { name: "Known" });
  check((await known.count()) === 3, "Magic Initiate marks the 3 Wizard cantrips already chosen as Known");
  await pick("Two cantrips", 2);
  await pick("One level 1 spell", 1);
  await shot("builder-spells");
  await page.getByRole("button", { name: /^Next: Name and finish/ }).click();
  await page.getByLabel("Character name").fill("Oryn Vale");
  await page.getByText("Every choice is made.").waitFor();
  check(true, "wizard builder reports no open choices after spells and feats");
  await tap("button", "Save to vault");
  await page.getByRole("heading", { name: "Oryn Vale" }).waitFor();
  await tap("button", "Spells");
  await page.getByText("Save DC").waitFor();
  const dc = await page.locator(".ability", { hasText: "Save DC" }).locator(".mod").innerText();
  check(dc === "13", `Wizard spell save DC is 13 (8 + Int 17 → +3 + PB 2), got ${dc}`);
  check((await page.locator(".pip").count()) === 2, "two level 1 spell slots");
  await page.locator(".pip").first().click();
  check((await page.locator('.pip[aria-pressed="true"]').count()) === 1, "spending a slot marks it used");
  await shot("sheet-spells-wizard");

  // ----- Multiclassing: the Wizard takes a level of Fighter -----
  await tap("button", "Notes");
  await tap("button", "Level up");
  await tap("button", "Add a class");
  const newClass = page.getByRole("group", { name: "New class" });
  check(await newClass.getByRole("button", { name: /^Barbarian/ }).isDisabled(), "Barbarian is unavailable without Strength 13");
  check(/Needs Strength 13 or higher/.test(await newClass.getByRole("button", { name: /^Barbarian/ }).innerText()), "the reason is shown on the class");
  await newClass.getByRole("button", { name: /^Fighter/ }).click();
  await shot("level-up-multiclass");
  await page.getByRole("button", { name: "Reach level 2" }).click();
  await page.waitForTimeout(200);
  check(/Wizard 1 \/ Fighter 1/.test(await page.locator(".sheet-top").innerText()), "header shows Wizard 1 / Fighter 1");
  const mcTodo = await page.locator("main").innerText();
  check(/Fighter: Fighting Style/.test(mcTodo) && /Fighter: Weapon Mastery/.test(mcTodo), "the Fighter's level 1 choices appear under To do");
  await page.getByRole("button", { name: /^Defense/ }).click();
  await tap("button", "Skills");
  check(/Light armor, Medium armor, Shields/.test(await page.locator("main").innerText()), "the Fighter adds Light and Medium armor and Shields, not Heavy");
  await tap("button", "Spells");
  check((await page.locator(".pip").count()) === 2, "a single spellcasting class keeps its own slots");
  await shot("sheet-multiclass");

  // ----- High levels: Dwarf Warlock (Soldier) from 1 to 11 -----
  await page.getByRole("button", { name: "Back to the vault" }).click();
  await tap("button", "Build a character");
  await page.getByRole("button", { name: /^Warlock/ }).click();
  await page.getByRole("button", { name: /^Next: Species/ }).click();
  await page.getByRole("button", { name: /^Dwarf/ }).click();
  await page.getByRole("button", { name: /^Next: Background/ }).click();
  await page.getByRole("button", { name: /^Soldier/ }).click();
  await page.getByRole("group", { name: "Plus two" }).getByRole("button", { name: "Dexterity" }).click();
  await page.getByRole("group", { name: "Plus one" }).getByRole("button", { name: "Constitution" }).click();
  await page.getByRole("button", { name: /^Next: Abilities/ }).click();
  await page.getByRole("button", { name: /^Next: Class options/ }).click();
  const wlSkills = page.getByRole("group", { name: "Class skills" });
  await wlSkills.getByRole("button", { name: "Arcana" }).click();
  await wlSkills.getByRole("button", { name: "Deception" }).click();
  check(await page.getByRole("button", { name: /^Thirsting Blade/ }).isDisabled(), "Thirsting Blade is unavailable at level 1");
  await page.getByRole("button", { name: /^Armor of Shadows/ }).click();
  await shot("builder-invocations");
  await page.getByRole("button", { name: /^Next: Equipment/ }).click();
  await page.getByRole("button", { name: /^Option A/ }).nth(0).click();
  await page.getByRole("button", { name: /^Option A/ }).nth(1).click();
  await page.getByRole("button", { name: /^Next: Spells/ }).click();
  await page.getByRole("heading", { name: "Warlock cantrips" }).waitFor();
  await pick("Warlock cantrips", 2);
  await pick("Prepared Warlock spells", 2);
  await page.getByRole("button", { name: /^Next: Name and finish/ }).click();
  await page.getByLabel("Character name").fill("Brask Coalhand");
  await page.getByText("Every choice is made.").waitFor();
  check(true, "warlock builder accepts one invocation at level 1");
  await tap("button", "Save to vault");
  await page.getByRole("heading", { name: "Brask Coalhand" }).waitFor();
  await tap("button", "Notes");
  for (let next = 2; next <= 11; next++) {
    await tap("button", "Level up");
    await page.getByRole("button", { name: `Reach level ${next}` }).click();
    await page.waitForTimeout(150);
  }
  check(/Warlock 11/.test(await page.locator(".sheet-top").innerText()), "the Warlock reaches level 11");
  const todo = await page.locator("main").innerText();
  check(/Choose 6 more Eldritch Invocations/.test(todo), "level 11 asks for 6 more invocations (7 in all)");
  check(/Choose a level 6 spell for Mystic Arcanum/.test(todo), "level 11 asks for a level 6 Mystic Arcanum");
  check(await page.getByRole("button", { name: /^Thirsting Blade/ }).isDisabled(), "Thirsting Blade waits for Pact of the Blade");
  await page.getByRole("button", { name: /^Pact of the Blade/ }).click();
  check(!(await page.getByRole("button", { name: /^Thirsting Blade/ }).isDisabled()), "Pact of the Blade unlocks Thirsting Blade");
  await page.getByRole("button", { name: /^Thirsting Blade/ }).click();
  await pick("Mystic Arcanum: level 6 spell", 1);
  await page.waitForTimeout(200);
  check(!/Mystic Arcanum/.test(await page.locator("main").innerText().then((t) => t.split("Features and traits")[0])), "choosing the arcanum clears it from To do");
  // A homebrew subclass, created and chosen from To do.
  await tap("button", "Create your own subclass");
  const sub = page.getByRole("dialog");
  await sub.getByLabel("Subclass name").fill("The Hollow Star");
  await sub.getByLabel("Feature name").fill("Starlit Mantle");
  await sub.getByLabel("What it does").fill("Dim light around you.");
  await sub.getByRole("button", { name: "Add a feature" }).click();
  await sub.getByLabel("Class level").nth(1).selectOption("6");
  await sub.getByLabel("Feature name").nth(1).fill("Void Step");
  await sub.getByText("It has limited uses").nth(1).click();
  await sub.getByLabel("Uses", { exact: true }).fill("2");
  await shot("subclass-form");
  await sub.getByRole("button", { name: "Create subclass" }).click();
  await page.waitForTimeout(200);
  check(/Warlock 11 \(The Hollow Star\)/.test(await page.locator(".sheet-top").innerText()), "creating a subclass chooses it");
  check(/Void Step/.test(await page.locator("main").innerText()), "the homebrew subclass's features are listed");
  await shot("sheet-warlock-11");
  await tap("button", "Actions");
  check(/The Attack action makes 2 attacks \(Thirsting Blade/.test(await page.locator("main").innerText()), "Thirsting Blade gives two attacks");
  check(/Free cast: /.test(await page.locator("main").innerText()), "the arcanum spell has a free cast per Long Rest");
  await shot("sheet-warlock-actions");

  // ----- Homebrew: a bonus, a feature with uses, and an attack -----
  const acNow = async () => Number(await page.locator(".vital", { hasText: "AC" }).locator(".value").innerText());
  const acBefore = await acNow();
  await tap("button", "Notes");
  await tap("button", "Add a bonus");
  await page.getByRole("dialog").getByLabel("Comes from").fill("Ring of Protection");
  await page.getByRole("dialog").getByLabel("Changes").selectOption("ac");
  await page.getByRole("dialog").getByLabel("Amount").fill("1");
  await tap("button", "Add bonus");
  check((await acNow()) === acBefore + 1, `a +1 AC bonus raises AC from ${acBefore} to ${acBefore + 1}`);
  await tap("button", "Add a feature");
  await page.getByRole("dialog").getByLabel("Name").fill("Lucky Charm");
  await page.getByRole("dialog").getByLabel("Group").selectOption("Magic item");
  await page.getByRole("dialog").getByLabel("What it does").fill("Reroll one d20 you just rolled.");
  await page.getByRole("dialog").getByText("It has limited uses").click();
  await page.getByRole("dialog").getByLabel("Uses", { exact: true }).fill("2");
  await tap("button", "Add feature");
  await shot("sheet-homebrew-notes");
  check(/Magic item, 2 uses per Long Rest/.test(await page.locator("main").innerText()), "the feature is listed with its uses");
  await tap("button", "Actions");
  await tap("button", "Add an attack");
  await page.getByRole("dialog").getByLabel("Name").fill("Hexblade Dagger");
  await page.getByRole("dialog").getByLabel("Uses this ability").selectOption("cha");
  await page.getByRole("dialog").getByLabel("Extra bonus to hit").fill("1");
  await page.getByRole("dialog").getByLabel("Damage dice").fill("two d4");
  check(await page.getByRole("button", { name: "Add attack" }).isDisabled(), "an unreadable damage roll can't be saved");
  await page.getByRole("dialog").getByLabel("Damage dice").fill("1d4");
  await page.getByRole("dialog").getByLabel("Damage type").fill("piercing");
  await tap("button", "Add attack");
  const hbActions = await page.locator("main").innerText();
  check(/Hexblade Dagger/.test(hbActions), "the homebrew attack is listed");
  check(/Lucky Charm\s+2 of 2 left/.test(hbActions), "the feature's uses are tracked under Limited uses");
  await shot("sheet-homebrew-actions");
  await page.reload();
  await page.getByRole("heading", { name: "Brask Coalhand" }).waitFor();
  const acAfter = await acNow();
  const tabText = await page.locator("main").innerText();
  check(acAfter === acBefore + 1 && /Hexblade Dagger/.test(tabText), "homebrew added just before a reload survives it");

  // ----- A phone on its side: a one-line top bar, the tabs in a rail on the left, the content gets the height -----
  const hpNow = async () => Number((await page.locator(".hp-value").innerText()).split("/")[0].trim());
  const TAB_HEADINGS = { Actions: "Attacks", Skills: "Skills", Spells: "Spell slots", Gear: "Inventory", Notes: "Features and traits" };
  for (const [width, height, minContent] of [
    [844, 390, 250],
    [932, 430, 250],
    [667, 375, 250],
  ]) {
    const at = `${width}×${height}`;
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    const rail = page.getByRole("navigation", { name: "Sheet sections" });
    const railBox = await rail.boundingBox();
    check(railBox && railBox.x === 0 && railBox.height >= height - 1 && railBox.width < 120, `${at}: the tabs stand in a rail down the left`);
    const barBottom = await page.locator(".sheet-top").evaluate((el) => el.getBoundingClientRect().bottom);
    check(height - barBottom >= minContent, `${at}: the content gets ${Math.round(height - barBottom)} pixels of height (at least ${minContent})`);
    const barControls = await page.locator(".sheet-top button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0));
    check(barControls.every((r) => r.right <= width && r.bottom <= barBottom + 1), `${at}: every top bar control sits on its one line, inside the screen`);
    for (const [tab, heading] of Object.entries(TAB_HEADINGS)) {
      await rail.getByRole("button", { name: tab }).click();
      await page.getByRole("heading", { name: heading, exact: true }).first().waitFor();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check(overflow <= 0, `${at}: ${tab} shows "${heading}" with nothing running off the side`);
    }
    await shot(`sheet-sideways-${width}x${height}`);
    await rail.getByRole("button", { name: "Skills" }).click();
    await page.locator(".ability", { hasText: "Strength" }).first().click();
    await page.locator(".roll-result .total").waitFor();
    check(/Strength/.test(await page.getByRole("dialog").innerText()), `${at}: tapping Strength rolls a check`);
    await page.keyboard.press("Escape");
    const before = await hpNow();
    await page.locator(".hp-vital").click();
    await page.getByLabel("Amount").fill("2");
    await tap("button", "Take damage");
    check((await hpNow()) === before - 2, `${at}: taking 2 damage from the top bar leaves ${before - 2} HP`);
    await page.getByLabel("Amount").fill("2");
    await tap("button", "Heal");
    check((await hpNow()) === before, `${at}: healing 2 brings it back to ${before}`);
    await page.keyboard.press("Escape");
    await page.locator(".sheet-top").getByRole("button", { name: "Roll dice" }).click();
    await page.getByRole("button", { name: "d20", exact: true }).click();
    const d20 = Number(await page.locator(".roll-result .total").innerText());
    check(d20 >= 1 && d20 <= 20 && (await page.locator(".die-fab").count()) === 0, `${at}: the dice sit in the top bar (rolled ${d20}), not over the content`);
    await page.keyboard.press("Escape");
  }
  // Conditions show in the one-line bar.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(250);
  await page.locator(".sheet-top").getByRole("button", { name: "Conditions" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Poisoned" }).click();
  await page.keyboard.press("Escape");
  check(/Poisoned/.test(await page.locator(".sheet-top").innerText()), "844×390: an active condition shows in the top bar");
  await shot("sheet-sideways-condition");
  await page.locator(".sheet-top").getByRole("button", { name: "Poisoned" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Poisoned" }).click();
  await page.keyboard.press("Escape");
  check(!/Poisoned/.test(await page.locator(".sheet-top").innerText()), "844×390: and leaves it once removed");

  // ----- Tablet and desktop: every section side by side, no tab bar -----
  const SECTIONS = ["Actions", "Abilities and skills", "Spells", "Inventory", "Features", "Notes"];
  const HEADINGS = ["Attacks", "Abilities", "Skills", "Spell slots", "Inventory", "Features and traits", "Homebrew", "Notes", "Character"];
  for (const [width, height, cols] of [
    [820, 1180, 2],
    [1180, 820, 3],
    [1366, 900, 3],
    [1920, 1080, 5],
  ]) {
    const at = `${width}×${height}`;
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    check((await page.locator(".tabbar").count()) === 0, `${at}: no tab bar`);
    const blocks = await page.locator(".sheet-block").evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { name: el.getAttribute("aria-label"), left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY, shown: r.height > 0 && getComputedStyle(el).visibility === "visible" };
      }),
    );
    check(SECTIONS.every((n) => blocks.some((b) => b.name === n && b.shown)), `${at}: every section shows at once (${SECTIONS.join(", ")})`);
    check(new Set(blocks.map((b) => Math.round(b.left))).size === cols, `${at}: ${cols} columns`);
    const overlap = blocks.some((a, i) => blocks.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
    check(!overlap, `${at}: no section overlaps another`);
    for (const h of HEADINGS) check(await page.getByRole("heading", { name: h, exact: true }).first().isVisible(), `${at}: "${h}" is on the page`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(overflow <= 0 && blocks.every((b) => b.right <= width), `${at}: nothing runs off the side of the screen`);
    // Columns are packed: the page is no taller than the tallest column, so short columns leave no gap below.
    const tallest = Math.max(...blocks.map((b) => b.bottom));
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    check(pageHeight - tallest < 200, `${at}: the page ends with the tallest column`);
    await shot(`sheet-${width}x${height}`);

    // Rolling and hit points still work.
    await page.locator(".ability", { hasText: "Strength" }).first().click();
    await page.locator(".roll-result .total").waitFor();
    check(/Strength/.test(await page.getByRole("dialog").innerText()), `${at}: tapping Strength rolls a check`);
    await page.keyboard.press("Escape");
    const before = await hpNow();
    await page.locator(".hp-vital").click();
    await page.getByLabel("Amount").fill("3");
    await tap("button", "Take damage");
    check((await hpNow()) === before - 3, `${at}: taking 3 damage leaves ${before - 3} HP`);
    await page.getByLabel("Amount").fill("3");
    await tap("button", "Heal");
    check((await hpNow()) === before, `${at}: healing 3 brings it back to ${before}`);
    await page.keyboard.press("Escape");
    await page.locator(".sheet-top").getByRole("button", { name: "Roll dice" }).click();
    await page.getByRole("button", { name: "d20", exact: true }).click();
    const d20 = Number(await page.locator(".roll-result .total").innerText());
    check(d20 >= 1 && d20 <= 20 && (await page.locator(".die-fab").count()) === 0, `${at}: the dice sit in the top bar (rolled ${d20}), not over the columns`);
    await page.keyboard.press("Escape");
  }
  // Turning a tablet keeps what's open: the sections stay mounted as the columns change.
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.waitForTimeout(250);
  await tap("button", "Level up");
  await page.getByRole("button", { name: "Reach level 12" }).waitFor();
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.waitForTimeout(300);
  check(await page.getByRole("button", { name: "Reach level 12" }).isVisible(), "turning the tablet keeps the level-up dialog open");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.waitForTimeout(250);
  await page.getByText(/choices are still open/).click();
  await page.waitForTimeout(600);
  check(await page.locator("#todo").evaluate((el) => el.getBoundingClientRect().top < window.innerHeight), "the To do banner scrolls to the open choices");

  // ----- The builder on a wide screen: the character so far beside the step, long lists in columns -----
  const columnsOf = (locator) => locator.evaluateAll((els) => new Set(els.filter((el) => el.getClientRects().length).map((el) => Math.round(el.getBoundingClientRect().left))).size);
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  await page.getByRole("button", { name: "Back to the vault" }).click();
  await tap("button", "Build a character");
  await page.getByRole("heading", { name: "Build a character" }).waitFor();
  check(await page.locator(".builder-summary").isVisible(), "1366×900: the builder shows the character so far beside the steps");
  check((await columnsOf(page.locator(".choice-grid").first().locator(".choice"))) >= 4, "1366×900: the classes are laid out in at least 4 columns");
  await page.getByRole("button", { name: /^Warlock/ }).click();
  check(/Warlock 1/.test(await page.locator(".builder-summary").innerText()), "the summary follows the chosen class");
  await page.getByRole("button", { name: /^Next: Species/ }).click();
  // A species of the player's own: made in the builder, chosen at once, its traits shown like the SRD's.
  await page.getByRole("button", { name: "Make your own species" }).click();
  await page.getByLabel("Species name").fill("Mothfolk");
  await page.getByLabel("Speed (feet)").fill("35");
  await page.getByLabel("Darkvision").selectOption("60");
  await page.getByLabel("Trait name").fill("Dusty wings");
  await page.getByLabel("What it does").fill("You fall slowly, like a leaf.");
  await shot("builder-own-species-form");
  await page.getByRole("button", { name: "Create species" }).click();
  await page.getByRole("heading", { name: "Mothfolk traits" }).waitFor();
  check(/Mothfolk/.test(await page.locator(".builder-summary").innerText()), "the player's own species is chosen at once, and the summary follows it");
  check((await page.getByRole("button", { name: /^Mothfolk.*Your own, Medium, speed 35 ft/ }).count()) === 1, "it is listed with the SRD's species, marked as the player's own");
  await page.locator("details.feature summary", { hasText: "Dusty wings" }).click();
  check(await page.getByText("You fall slowly, like a leaf.").isVisible(), "its trait opens like an SRD species' traits");
  await shot("builder-own-species");
  await page.getByRole("button", { name: /^Dwarf/ }).click();
  await page.getByRole("button", { name: /^Next: Background/ }).click();
  await page.getByRole("button", { name: /^Soldier/ }).click();
  await page.getByRole("group", { name: "Plus two" }).getByRole("button", { name: "Dexterity" }).click();
  await page.getByRole("group", { name: "Plus one" }).getByRole("button", { name: "Constitution" }).click();
  await page.getByRole("button", { name: /^Next: Abilities/ }).click();
  await page.getByRole("button", { name: /^Next: Class options/ }).click();
  const invocations = page.getByRole("button", { name: /^Armor of Shadows/ }).locator("xpath=..").locator(".choice");
  check((await columnsOf(invocations)) >= 4, "1366×900: the invocations are laid out in at least 4 columns");
  check(await noOverflow(), "1366×900: the class options run off no side");
  await shot("builder-wide-invocations");
  const wSkills = page.getByRole("group", { name: "Class skills" });
  await wSkills.getByRole("button", { name: "Arcana" }).click();
  await wSkills.getByRole("button", { name: "Deception" }).click();
  await page.getByRole("button", { name: /^Armor of Shadows/ }).click();
  await page.getByRole("button", { name: /^Next: Equipment/ }).click();
  const equipmentTops = await page.locator(".builder-pair > .section").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  check(equipmentTops.length === 2 && equipmentTops[0] === equipmentTops[1], "1366×900: class and background equipment stand side by side");
  await page.getByRole("button", { name: /^Option A/ }).nth(0).click();
  await page.getByRole("button", { name: /^Option A/ }).nth(1).click();
  await page.getByRole("button", { name: /^Next: Spells/ }).click();
  await page.getByRole("heading", { name: "Warlock cantrips" }).waitFor();
  check((await columnsOf(page.locator(".spell-list").first().locator("details"))) >= 2, "1366×900: the spells are laid out in columns");
  check(await noOverflow(), "1366×900: the spells run off no side");
  await shot("builder-wide-spells");
  await pick("Warlock cantrips", 2);
  await pick("Prepared Warlock spells", 2);
  await page.getByRole("button", { name: /^Next: Name and finish/ }).click();
  await page.getByLabel("Character name").fill("Ilsa Dusk");
  await page.getByText("Every choice is made.").waitFor();
  check(/Open choices: none/.test(await page.locator(".builder-summary").innerText()), "the summary agrees that every choice is made");
  await tap("button", "Save to vault");
  await page.getByRole("heading", { name: "Ilsa Dusk", level: 1 }).waitFor();
  check(true, "1366×900: the wide builder saves the character to the vault");
  // Level-up on a wide screen: the classes beside what the level brings.
  await tap("button", "Level up");
  await tap("button", "Add a class");
  const dialogWidth = (await page.getByRole("dialog").boundingBox()).width;
  check(dialogWidth > 700, `1366×900: the level-up dialog uses the width (${Math.round(dialogWidth)} pixels)`);
  check((await columnsOf(page.getByRole("group", { name: "New class" }).locator(".choice"))) >= 3, "1366×900: the classes to add are in at least 3 columns");
  await shot("level-up-wide");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  console.log(`\nAll checks passed. Screenshots in ${SHOTS}`);
} catch (e) {
  await shot("failure").catch(() => {});
  console.error(`\n${e.message}`);
  if (errors.length) console.error(`Console errors: ${errors.join(" | ")}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
