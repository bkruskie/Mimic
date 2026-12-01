# ADR 0010: One DM workspace, and creation tools built into it

Date: 2026-11-29. Status: accepted (owner, Nov 29, 2026).

## Context

Mimic Box runs a game well: maps with fog and light, fights, handouts, world pages, scenes, sessions, co-DMs and players on their phones. The owner wants it to be where a DM *makes* a campaign too, in the spirit of Roll20 at the table and Inkarnate for maps: a DM should be able to create maps, their own rules and their campaign inside Mimic Box, with an interface that is intuitive for building as well as for playing. Players keep the phone experience they have.

Today the DM's studio is two places. Prepare is a row of tabs with a form page each, and Play is the map beside a session panel, with map tools as rows of text buttons above the map. Neither leaves room for creation tools: a map creator needs the map edge to edge, a palette and tool options; a rules workshop and a campaign creator need lists beside the thing being edited.

## Decision

- **One workspace for prep and play.** The studio becomes one screen in two modes, Prepare and Play, chosen in a top bar that also names the campaign, what is open and (in Play) the session. The **middle** shows the thing being worked on, edge to edge: a map, or a page such as a world entry. A **left tool rail** holds the tools for what is in the middle: play tools on a map in Play (move, reveal, hide, walls, doors, lights, pins, measure, areas, layers), map-making tools on a map in Prepare, page tools on a page. A **right panel** holds the campaign's lists and the session in tabs (in Play: log and rolls, fight, scene, journal, party, library; in Prepare: maps, objects, world, quests, timeline, rules, library, fights, handouts, scenes). Tool options and the turn order float over the map rather than pushing it down. On a phone the rail becomes one tool button on the map and the panels become bottom tabs; on a tablet the right panel folds over the map. The design is drawn on the canvas "Mimic Box: DM workspace". Design rule 4 ("prepare and play are separate") holds as two modes of one frame: prep tools never show in Play.
- **The order of work**, each a vertical slice that ships working:
  1. the workspace, carrying every current Prepare and Play feature over;
  2. a **battle map creator** in Prepare: floors and terrain painted on the grid, walls and doors that become the walls that block sight in play, lights, objects, text labels, sent straight to play or exported as a picture. It draws with PixiJS, as the map renderer was always planned to (and as `docs/benchmarks.md` suggested for tokens);
  3. **world and region maps** (Inkarnate-style): landmass and coastline brushes, terrain textures, mountain, forest and settlement stamps, rivers and roads, lettering, compass and scale;
  4. a **rules workshop**: the DM's own classes with level-by-level features, items, spells, feats, creatures and conditions, using a small formula language, saved as packs that can be shared, and later whole systems;
  5. a **campaign creator**: calendars and timelines, quests with objectives, factions and their relations, random tables, a quick NPC builder and a prep checklist per session;
  6. a **desktop app** for the DM (Windows and macOS), keeping large maps and art on disk and letting players on the same Wi-Fi join without swapping codes.
- **Built-in art is original, drawn by code.** Floor and terrain textures, objects (furniture, crates, trees, rocks, boats…) and map stamps are generated or drawn by Mimic Box's own code, like the demo maps and token figures, so there is no licence to track. DMs can always import their own pictures as floors, objects and maps. Public-domain (CC0) packs may be added later, each with its licence recorded, only if the owner asks.
  - The owner chose to add one attributed set on Nov 30, 2026: the 3D dice are "Polyhedral Dice Set for DnD" by bronkula (https://www.thingiverse.com/thing:3472349), remixed from Tim Edwards' "OpenSCAD Polyhedral Dice" (https://www.thingiverse.com/thing:1043661), under Creative Commons Attribution (CC BY; the set's LICENSE.txt names no version). The credit is recorded in NOTICE.md and the README, and shown in the app beside the SRD's (the vault, a character's Notes tab, and the studio's Prepare → Campaign). Only meshes converted by `tools/dice/convert.mjs` are shipped, in `apps/companion/public/dice/`.

## Consequences

- The studio's layout changes for everyone: every Prepare and Play feature moves into the new frame, and the browser tests and accessibility audit move with it. It lands in slices that keep the tests passing, the play view first.
- A map made in Mimic Box carries real walls, doors and lights, so it needs no lining up afterwards; an imported picture still works as today.
- The map renderer moves to PixiJS, which the phone benchmark has to keep passing. (Nov 30, 2026: the battle map creator's first slice draws its picture as SVG in the browser, from the same plan code as the demo maps, and cuts it into tiles like any map; PixiJS waits until a creation tool needs live rendering the browser's SVG can't keep up with.)
- The art library grows only as fast as it can be drawn by code, so it starts small and plain, and grows by theme (tavern, dungeon, wilds, harbour).
