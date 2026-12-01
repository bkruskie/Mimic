# Mimic Box VTT

A free, local-first tabletop roleplaying platform. Players keep their characters on their own devices; the DM's computer hosts the game; nothing costs anything to use or run.

**Status: Phases 1 to 3 done; Phase 4 and combat under way.** A character sheet for D&D 5e (2024 rules, SRD 5.2.1 content) that installs to a phone's home screen and works fully offline, and a first table: the DM hosts a game from a browser page and players join from their sheets with an invite link. The full plan is in [docs/architecture.md](docs/architecture.md).

## What works today

- Build a level 1 character in a guided builder: any SRD class, species and background; standard array, point buy, 4d6 or your own scores; skills, Expertise, Weapon Mastery, Fighting Style, Divine and Primal Orders; starting equipment; cantrips, prepared spells and Magic Initiate.
- A computed sheet: abilities, saves, skills, passive scores, AC, initiative, speed, HP, attacks and spellcasting, with a breakdown of where each number comes from.
- Tap any number to roll it, with Advantage, Disadvantage, damage and critical damage from the result, plus a free dice pad and a roll history.
- Track HP, temporary HP, death saves, conditions, Exhaustion, limited-use features, spell slots and Pact Magic; Short and Long Rests.
- Level up to 20 with average or rolled HP, including multiclassing. New choices (subclass, Ability Score Improvements, Eldritch Invocations, Metamagic, Epic Boons) appear under To do.
- Homebrew: your own features, attacks, subclasses, species and bonuses, each shown where the numbers are explained. A species of your own (name, creature type, size, speed, darkvision and traits) is made right in the builder.
- Phone, tablet and desktop layouts.
- Play at a DM's table: the DM opens `studio.html`, creates a campaign and shares the invite link or QR code. Players join from their sheet; the DM sees the party's sheets and rolls, can roll in secret, and can open a read-only table display (`display.html`) on a second screen. In a game, players choose where their rolls go: everyone, the DM only (for a secret check), or just themselves, and their roll history says where each one went. Devices meet through public Nostr relays and connect directly; nothing is stored on a server.
- The DM can deal damage, heal, give temporary hit points and set conditions on a connected player's sheet; the player is told what changed.
- Maps: the DM adds a battle map image, lines up a grid of squares or hexes (in rows or columns) or uses no grid at all, reveals cells and places tokens. Players see only revealed cells (the hidden parts are painted over before the picture leaves the DM's device) and drag their own token; anyone can measure distances. The DM can draw walls and doors, place pins on their own layer or the players' (a trap only they see, an exit the party sees once it's revealed), and have squares revealed as the party explores; players open and close doors next to their token. Anyone at the table can place an area template (the SRD's Cone, Cube, Cylinder, Emanation, Line and Sphere) that everyone sees, with the squares it covers lit up; players keep up to three at once, and the DM can clear them all. The DM can hand a creature to a player (a familiar, a summoned creature, a mount): that player moves it and always sees it, it scouts for the party, and its turn in a fight is theirs to play. In combat, the acting token glows on every map. Creatures wear a figure for their kind (a skull for the undead, a paw for beasts, a cog for constructs), original drawings made for Mimic Box, with their number on a badge when several share a name. The table display shows the map too. Players get a table view built for their screen: the map across a phone in portrait with the game below it, or beside a side panel they can resize and fold on a phone on its side, a tablet or a laptop.
- Combat: the DM starts a fight with the party, adds creatures (hidden or not) and steps through turns; players roll initiative from their sheet and see when it's their turn. The DM can mark a creature prone, restrained or any other SRD condition, for a number of rounds or until removed; players and the table display see a visible creature's conditions in the turn order, and a condition runs out by itself as the creature's turn ends. Tokens with conditions carry a small numbered marker on every map, and player characters' conditions show in the turn order too.
- Handouts: the DM writes letters and clues in private and shows them to the party and the table display when ready, with an optional picture that is sent only once the handout is shown.
- PDF handouts: attach a PDF of up to 20 pages to a handout and the DM's computer turns its pages into pictures, so players get numbered page images (never the PDF itself) once it's shown.
- World notes: places, people, factions, quests and lore, nested by place. Each paragraph has its own reveal switch, so players read what they have learned in their journal and never the DM's secrets. An entry can have a picture (a portrait, a view of a place) with its own reveal switch. Entries read as pages, with a trail of where they sit, [[links]] between them, and a show or hide switch on every paragraph; players' journals are the same pages, with only what they've learned.
- Prepare anywhere: after one visit the studio works with no connection. Everything saves on your computer, and hosting starts when you're back online.
- No internet at the table: players on the DM's Wi-Fi join by scanning a code on the DM's screen and showing back a reply. The devices connect directly, with no relay (ADR 0006).
- Backups: the DM downloads a campaign file to keep or move to another computer; players back up every character in one file.
- Inventory with equip toggles and SRD item lookup, coins, notes and a portrait.
- Characters live in a vault on the device (IndexedDB), with a trash you can restore from, and export or import as `.mimicbox-character` files.
- New here? The empty vault offers three ready-made sample characters (a fighter, a wizard and a cleric), and the studio offers a demo campaign, "The Dark Lamp": a short original adventure with code-drawn maps, secrets, handouts and SRD monsters.
- On tablets and desktops the sheet shows every section at once, in two to five columns with no tabs; phones keep the tabs, and on a phone held sideways the sheet gets a one-line top bar with the tabs down the side. The builder and level-up use the width on wide screens, with a summary of the character so far.
- Link another device (a phone and a laptop, say) by scanning a code: the two swap characters directly, with no account or server, online or on the same Wi-Fi with no internet. The newer copy of each character wins, and the older one goes to the trash.

Not yet: multiclassing, homebrew forms, Pathfinder 2e, Neon Odyssey, and anything that needs a DM or a network.

In a fight, the DM adds monsters from the SRD's bestiary (330 stat blocks): several at once, numbered, with initiative and hit points rolled. Each creature's stat block opens from its name, and every attack bonus, damage roll, check and save in it rolls in secret with one tap.

Encounters can be prepared ahead ("Docks ambush: 4 goblins and a hidden boss, on the docks map") and run in one tap: the map goes up, the fight starts and every creature is placed. Each shows its difficulty against the party, low, moderate or high, from the SRD's XP budgets, or against a party the DM plans for before anyone has joined.

Maps can be dark: the party sees only what light reaches, from lights the DM places and torches or lanterns their tokens carry, plus what a character's darkvision shows (taken from their sheet). What they saw before stays on their map, dimmed, and creatures standing in the dark are never sent to them.

The table display has three layouts, picked on the display itself and kept for that window: the map edge to edge, the map beside the turn order and party, or the party and rolls with no map (for a wall TV beside a projected map). Its controls fade away when the pointer rests. Open more than one display (each picks its own layout), and put scene art up on them over the map: a tavern, a storm, a villain's face. Players' own devices never get it.

Add your own ambient sound and music (rain, a tavern, a battle theme) and play it from the DM's computer: several at once, each looping at its own volume, fading in and out. Sound files stay on that computer and aren't in backups. Switch on "Play for remote players too" and the mix streams live to players who joined by invite link (not those on the no-internet local path); each player taps to hear it and has their own mute and volume.

Dark by default, with a light Parchment theme for bright rooms and projectors. Each device picks its own (or follows the device setting), and a table display opened from the studio follows the DM's choice.

Plan the game as scenes, in order. Each holds the DM's notes, the map to show, the fight to run, and the handouts and world pages to reveal. In Play, the scene being played shows all of it with one tap each, and Next scene moves on and shows the next map. Group scenes into adventures: Next scene stays within the adventure being played, and when it's finished Play offers the next one. Copy prepared maps (with their pictures), world entries, handouts, encounters, adventures, pictures for the table and sounds into another campaign: links between them follow, and the copies arrive hidden from players. Keep your own library outside any campaign, with your own creatures that roll like the SRD's, and move it between computers as one file.

Invite a co-DM to help run play from their own computer: combat, the map in play, handouts and secret rolls, with prep, deleting and invites staying yours. Their invite can be ended at any time.

Start a session when the game begins and the studio keeps a log of what the party saw: fights, creatures falling, handouts and world pages revealed, the map changing, players joining and public rolls, plus notes the DM adds. Secret rolls and hidden creatures never reach it. When the session ends, the log becomes a recap draft to edit and share with the players as a handout.

The DM's studio has two modes. Prepare holds the world, maps, handouts, players and backups, one tab at a time. Play puts the map in play in the middle with the turn order, handouts to show, the party and the dice beside it.

## Run it

Requires Node 22+ and pnpm 10.

```sh
pnpm install
pnpm dev          # the character sheet at http://localhost:5173
pnpm check        # type check, unit tests, production build
pnpm test:e2e     # builds, then drives the sheet and a hosted game (DM and two players) in Chrome
```

The production build in `apps/companion/dist` is a static site. Host it anywhere (GitHub Pages, any static host, a USB stick); it uses relative paths.

## Repository

```text
apps/companion/          The apps: player sheet, DM studio and table display (React, Vite, PWA)
packages/table/          Hosting a game: protocol, host logic, maps and grids, world, links
packages/dice/           Dice notation parser and secure roller
packages/ruleset-dnd5e/  D&D 5e (2024) rules engine and the SRD 5.2.1 content pack
packages/local-store/    On-device vault (IndexedDB)
tools/srd-import/        Converts a Markdown copy of the SRD into the content pack
tools/icons/             Renders the app icon to PNG
tools/dice/              Converts the 3D dice models into the app's compact meshes
tests/e2e/               Browser tests: the character flow, and a hosted game
docs/                    Architecture plan, interface design rules (design.md) and decision records
```

## Content and licences

This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode. See [NOTICE.md](NOTICE.md).

3D dice: "Polyhedral Dice Set for DnD" by bronkula (https://www.thingiverse.com/thing:3472349), remixed from Tim Edwards' "OpenSCAD Polyhedral Dice" (https://www.thingiverse.com/thing:1043661), licensed under Creative Commons Attribution. Converted for the app by `tools/dice/convert.mjs`; see [NOTICE.md](NOTICE.md).

Fonts: Fraunces and Atkinson Hyperlegible, both under the SIL Open Font Licence. The app icon and interface icons were drawn for this project.

Mimic Box's own code is under the [MIT licence](LICENSE). The SRD content pack in `packages/ruleset-dnd5e/content` stays under CC-BY-4.0 with its attribution.

## Accessibility

Every screen is checked automatically in both themes, at phone and desktop widths (`pnpm test:a11y`, part of `pnpm test:e2e`): WCAG AA text contrast, 44-pixel touch targets, a full keyboard path with visible focus, dialogs that keep focus, reduced motion, and axe-core's other WCAG A and AA rules. See "Accessibility checks" in `docs/design.md`.
