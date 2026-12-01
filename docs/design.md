# Interface design rules

Mimic Box should feel like Roll20 at the table and World Anvil in the world: simple and direct during play, deep and explorable when preparing. These rules apply to every screen. A change that breaks one needs a reason written in its pull request.

The first sketches of this direction are on the design canvas "Mimic Box: interface direction" (DM Play mode, a world entry in Prepare mode, a player's journal on a phone). The DM workspace that brings prep, play and the creation tools into one frame is on the canvas "Mimic Box: DM workspace" (ADR 0010).

## Space

1. **No dead space.** Every area of the screen has a job. Empty margins, decorative panels and blank columns are removed, not filled.
2. **The map is the table.** In play, the map takes the largest area on every device. Everything else sits beside it, over it or one tap away, never in front of it for long.
3. **Finished things fold away.** A panel whose work is done shrinks to a line or a pill. For example, the invite becomes "4 of 4 players" once the party is in.
4. **Prepare and play are separate.** They are two modes of one workspace (ADR 0010): the same frame, with the thing being worked on in the middle, its tools in a rail on the left and the campaign's lists in a panel on the right. Prep tools (making maps, writing the world, handouts, backups) never show in Play. Play shows only what a session needs, with prepared items pinned and revealed in one tap.

## Screens and orientation

Every screen is built for all four shapes, and tested at each:

| Shape | Layout |
| --- | --- |
| Phone, portrait | One area at a time, chosen with bottom tabs (Sheet, Map, Journal, Party). The map is one tap away and keeps its zoom and position. |
| Phone, landscape | The map fills the screen; the sheet or other panels slide in from the side over it. |
| Tablet | The map plus one side panel the user can resize or fold away. |
| Laptop, desktop, TV | Map in the middle, panels on one or both sides, all adjustable. The table display uses the whole screen for the map. |

- Panels can be resized and folded, and the app remembers each person's layout on their device.
- Touch targets are at least 44 pixels; nothing depends on hover.
- Text never runs wider than about 80 characters, even on wide screens.

## Controls

1. **Every control earns its place.** A button exists because it does something the person would miss. Rare actions move into menus; actions that belong together merge.
2. **One obvious next step.** Each screen has at most one primary button at a time.
3. **Show the state, not a setting.** Secrets look secret everywhere: content only the DM can see wears a dashed violet outline, so nobody has to read a label to know.
4. **Plain words.** Sentence case, specific verbs, and errors that say what happened and what to do (see CLAUDE.md).

## Depth

1. **The world is pages, not lists.** An entry has a large picture, a trail showing where it sits, and links to other entries.
2. **Players get the same depth for what they know.** Their journal uses the same pages, showing only what has been revealed.

## Themes and texture

1. **Colours come from tokens.** Every colour in `styles.css` is a token on `:root` (the map's own art aside). A theme is a set of token values under `:root[data-theme="…"]`; nothing else changes.
2. **Two themes now.** Dark, "inside the chest", is the default. Light, "Parchment", is for bright rooms and projectors. The choice belongs to the device, not the campaign (Dark, Light or Match device). It is set from the vault, the studio's campaign list or Prepare → Campaign, and a table display opened from the studio follows it.
3. **Texture is quiet.** A fine generated grain on the page and on every surface, a faint lamp glow from the top, and a lacquer highlight on panels. All of it is generated in CSS, so there are no image files and nothing licensed. Texture never sits on the map, and text contrast is checked with it on.
4. **A handout is paper on either theme** (`--paper`, `--ink`). DM-only content wears the violet veil (`--veil`) on both themes.

## Later polish

Themes per game system (deep red and gold for Pathfinder, synthwave for Neon Odyssey) arrive with those rulesets, as more token sets. Richer motion comes later too. The polish goes on top of the layout rules here; it never adds dead space or buries the map.

## Accessibility checks

The targets are WCAG 2.2 AA contrast, 44-pixel touch targets, full keyboard paths and reduced-motion support, with colour never carrying meaning alone. `pnpm test:a11y` (also the last step of `pnpm test:e2e`) checks them on the real app: a DM hosts a game over a local relay and a player joins, so every screen has content. It walks the vault and its dice settings, the builder, the join screen, every sheet section, the roll, hit point and dice dialogs (and the dice dialog, a roll and the roll history with rolls going to the DM only), the party drawer, a handout, a PDF handout's pages, the journal, the player's map in portrait and on its side and with an area template placed, the studio's campaign list (empty, offering the demo campaign, and filled), the demo campaign as it opens and its plan, every Prepare tab (empty, editing and filled, and a handout with a PDF attached), copying to another campaign, saving to and adding from the DM's library, the Library screen and writing a creature there, Play with combat running, a stat block, a co-DM's invite, join screen and Play view, and a co-DM joining on the DM's network (the DM's code, reading it and the reply), and the table display's map and party layouts. Each screen is checked at 390 and 1366 pixels wide (the display at 1280 by 720; the sheet, the builder and the player's map also on a phone on its side, 844 by 390, and the sheet and map at 667 by 375 too), in both themes, and screenshots of each land in `tests/e2e/screenshots/a11y/` with a JSON report.

On every screen the audit:

- measures the contrast of all visible text, field values and placeholders against the first opaque background behind them: the grain is ignored (the solid colour under it counts), and gradients such as the lamp glow are blended in at their strongest stop, keeping the worse result. 4.5:1, or 3:1 for large text;
- lists controls smaller than 44 by 44 pixels, except links inside running text (a check box counts with its label);
- presses Tab through the page and requires every control to be reached, to show a 2-pixel focus ring at 3:1 that no scrolling container clips, and not to sit hidden under a fixed bar; an open dialog must take focus and keep Tab inside it;
- with reduced motion requested, finds no running transition, animation or smooth scrolling;
- runs axe-core's WCAG A and AA rules other than contrast, for names, roles, headings and landmarks.

Map art (tiles, tokens, pins, fog) looks the same on both themes and is left out of the contrast and size checks; the controls and labels laid over the map are checked like everything else. Exceptions live in the `WAIVERS` list in `tests/e2e/a11y.mjs`, each with its reason. There is one: the side panel's resize bar is drawn 10 pixels wide, but the strip that takes the drag is 44.

What the first run found, and the fixes:

- **Contrast.** White on the dark theme's pink was 4.15:1, so `--tongue` is a little deeper (4.8:1). Pink used as text (the danger button, fumbles, the ruler) was 3.4:1 on dark surfaces and 4.4:1 on parchment, so text now uses a new `--tongue-text` token. Placeholders were the browser's grey (3.5:1) and now use `--bone-dim`. The light theme's "Your turn" banner put dark ink on deep pink; it uses `--on-accent`.
- **Touch targets.** Chips, segmented switches, builder steps, steppers, small inputs, toolbar buttons, world list items, disclosure rows, labels around check boxes, icon buttons and the stat block's roll links were 22 to 40 pixels. All now use the `--target` token (44 pixels); resource pips keep their 30-pixel coin inside a 44-pixel target.
- **Keyboard.** Dialogs and drawers didn't take focus or keep Tab inside, so Tab wandered behind them; they now take focus, wrap Tab, and hand focus back when they close. The portrait picker was unreachable (a label around a hidden file field) and is a button. Following a link in the journal or a world page lost focus; it moves to the new page's title. Focus rings clipped by rounded lists, the builder's step strip, scrolling panels and the map's edge now draw inside or scroll clear, and focused controls scroll clear of the tab bar, the builder's footer and the studio's bar. The side panel's resize bar shows a ring, and the display's side panel can be scrolled from the keyboard.
- **Semantics.** The map was an image with buttons inside, which screen readers flatten; it is a group described as a map. The player's map view gained a main landmark and a heading, the display's map layouts a heading, and heading levels no longer skip. Panel tabs use `aria-selected` only, the turn banner is a button that announces changes, and buttons whose names didn't contain their visible text (ability checks, hit points, stat block rolls, Adv) now do.
- **Motion and colour.** The CSS already removed motion; the sheet's smooth scroll to To do now respects reduced motion too. Finished builder steps carry a check mark, not only brighter text.

Non-text contrast (WCAG 1.4.11) is checked too: text fields' edges use `--edge`, 3:1 against every surface in both themes, and the current tab's mark uses `--tongue-text` (owner decision, Nov 29, 2026; panel and card borders stay `--seam`, since they decorate rather than identify a control). Not covered yet: the later builder steps, level-up, the sheet's homebrew forms and a second display, and a pass with a real screen reader.
