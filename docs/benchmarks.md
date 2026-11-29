# Map benchmarks

The Phase 5 gate includes "the phone benchmark passes": the map at 30 frames a second on a mid-range phone and 60 on a mid-range laptop, with 200 tokens (docs/architecture.md, Map renderer). This page records how that is measured, what the numbers were before and after the first round of work on it, and what changed.

## How to run it

```sh
pnpm bench                                   # builds the app, then runs tests/e2e/benchmark.mjs
node tests/e2e/benchmark.mjs --host-only     # only the host-side timings, in Node, no browser
node tests/e2e/benchmark.mjs --cpu=6 --repeat=5 --scenes=hex-dark
node tests/e2e/benchmark.mjs --trace         # also saves Chrome traces of the first zoom on each device
node tests/e2e/benchmark.mjs --css=".token{box-shadow:none}"   # try what a style change would save
```

It needs Chrome (`/usr/bin/google-chrome`, or `CHROME_PATH`). It prints a table against the targets and saves the raw numbers in `tests/e2e/screenshots/benchmark/results-*.json`. It is not part of `pnpm test:e2e`: it takes about five minutes and its numbers depend on the machine.

## Method

**Scenes.** Three 4000 by 4000 pixel maps, each cut into 64 tiles of 512 pixels, with 80-pixel cells and 200 tokens: 195 creatures (7 hidden, and 9 carrying torches on dark maps) and 5 party tokens, one of them the benchmark player's.

| scene | grid | cells | wall cells | doors | lights | tokens the player sees |
| --- | --- | --- | --- | --- | --- | --- |
| square-lit | squares, daylight | 2,500 | 360 | 25 | 0 | 193 |
| square-dark | squares, dark map | 2,500 | 360 | 25 | 20, and torches | 50 |
| hex-dark | hexes in rows, dark map | 2,900 | 424 | 30 | 24, and torches | 62 |

Every cell is revealed and exploring is on, so moves run the host's full sight work. The scenes are built by a seeded generator, so every run uses the same maps.

**Setting up.** The script writes the scenes as a campaign file and serves the built app, as `tests/e2e/table.mjs` does. The DM imports the campaign in the studio and hosts it over a WebSocket relay on the same machine. The player brings Wren's sheet, joins, and opens the table view. The DM adds Wren's token with a lantern and shows the map. Measuring starts once the player has received all 64 tiles.

**Devices.**
- Phone: the player's table view in a 390 by 844 window, with the page's CPU slowed down 4× through the DevTools protocol (`Emulation.setCPUThrottlingRate`).
- Laptop: the DM's map editor in a 1366 by 900 window at full speed.

**Measures.** Each is repeated 3 times per run, and the medians are reported.
- **Pan**: the map box scrolls a little every animation frame for 2.5 seconds at the zoom after six presses of the zoom-in button. Reported as frames a second, from `requestAnimationFrame`.
- **Drag**: a token is dragged back and forth over three cells for 2.5 seconds, with a pointer move every 16 ms. The player drags their own token; the DM drags a creature. Reported as frames a second.
- **Zoom step**: the zoom buttons are pressed 24 times, 250 ms apart. Each press's frame time is the click plus the frame that drew it. Its main-thread time is the click plus the style, layout and paint after the next animation frame, timed with a message posted from that frame. Frames come in whole vsyncs (16.7, 33.3, 50 ms), so the mean is reported.
- **Move**: a drop timed from the pointer coming up. For the player's move, the time until the DM's map shows the token in its new place, and, on dark maps, until the player's own darkness is redrawn from the host's answer (a full round trip). For the DM's drop, the time until the move is applied and painted.
- **Host**: in Node, through Vite, on the same scenes. A party token walks over 72 squares it hasn't visited before; after a warm-up round, each step times `movePlayerToken` (which runs `explore`) and then `publicMap` for 4 players and the display. `partyVision` on a fresh copy of the map shows what a first look costs, when no cache can answer.

**Targets.** The frame rates are the architecture's: 30 on the phone and 60 on the laptop. A run that misses one frame in 150 reads 59.6 fps, so a rate within 3% of the target counts as meeting it. The others are working targets of our own, not from the architecture:
- the host's work for a move fits in one laptop frame (16 ms);
- a zoom step is drawn within one frame at the device's target rate;
- a move reaches the DM's screen within 100 ms, and the round trip within 200 ms.

### Caveats

- **Throttled desktop Chrome only approximates a phone.** CPU throttling slows the page's main thread (JavaScript, style, layout, paint recording) but not rasterising, the GPU or the compositor. Memory, thermal limits and touch input aren't modelled. Treat the phone numbers as a relative guide and confirm on a real mid-range phone before calling the gate closed.
- **This machine rasterises in software.** It runs headless Chrome in a 2-vCPU container with no GPU, so the raster threads compete with the main thread. A zoom step's frame time includes rasterising the zoomed map, which a phone or laptop does on its GPU. That is why the main-thread time of a zoom step is reported beside its frame time.
- **Noise.** Other agents may have been running browser tests on the same host while these numbers were taken. Each figure below is the median of 3 runs, and each run takes the median of 3 repeats. Across runs, frame rates agreed within 1%, zoom steps within about 5 ms, and move times within about 10 ms (the per-run values are in the tables). Pan and drag sit at the 60 Hz cap, so they can't show improvements; they show only that nothing got slower.

## Results

Before: the base of this branch (`e400196`). After: this branch. Both were measured with the same script, 3 runs each, phone at 4× CPU slowdown.

**square-lit**: the player sees 193 tokens, the DM 200.

| measure | target | before | after | after, per run |
| --- | --- | --- | --- | --- |
| host: move + 5 views (ms) | ≤ 16 | 123 | 0.6 | 0.6, 0.7, 0.6 |
| host: partyVision, first look (ms) | | 38.7 | 1.4 | 1.4, 1.4, 1.4 |
| phone: pan (fps) | ≥ 30 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| phone: drag (fps) | ≥ 30 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| phone: zoom step frame (ms) | ≤ 33.3 | 50.1 | 55.0 | 55.0, 53.9, 57.4 |
| phone: zoom step, main thread (ms) | ≤ 33.3 | 47.5 | 49.9 | 49.9, 47.9, 52.4 |
| phone: move seen on the DM's map (ms) | ≤ 100 | 117 | 19 | 21, 17, 19 |
| laptop: pan (fps) | ≥ 60 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| laptop: drag (fps) | ≥ 60 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| laptop: zoom step frame (ms) | ≤ 16.7 | 34.0 | 28.2 | 28.2, 30.3, 28.2 |
| laptop: zoom step, main thread (ms) | ≤ 16.7 | 20.3 | 16.5 | 15.0, 16.8, 16.5 |
| laptop: DM's drop applied and painted (ms) | ≤ 100 | 110 | 27 | 27, 28, 25 |

**square-dark**: the player sees 50 tokens, the DM 200.

| measure | target | before | after | after, per run |
| --- | --- | --- | --- | --- |
| host: move + 5 views (ms) | ≤ 16 | 353 | 2.9 | 2.9, 2.9, 2.9 |
| host: partyVision, first look (ms) | | 44.8 | 2.9 | 2.9, 2.9, 2.9 |
| phone: pan (fps) | ≥ 30 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| phone: drag (fps) | ≥ 30 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| phone: zoom step frame (ms) | ≤ 33.3 | 28.1 | 29.0 | 29.5, 28.1, 29.0 |
| phone: zoom step, main thread (ms) | ≤ 33.3 | 25.8 | 27.2 | 28.1, 26.5, 27.2 |
| phone: move seen on the DM's map (ms) | ≤ 100 | 360 | 23 | 23, 31, 22 |
| phone: move, own sight redrawn (ms) | ≤ 200 | 331 | 58 | 58, 64, 55 |
| laptop: pan (fps) | ≥ 60 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| laptop: drag (fps) | ≥ 60 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| laptop: zoom step frame (ms) | ≤ 16.7 | 42.3 | 42.3 | 42.3, 42.3, 42.6 |
| laptop: zoom step, main thread (ms) | ≤ 16.7 | 20.3 | 18.7 | 19.0, 18.5, 18.7 |
| laptop: DM's drop applied and painted (ms) | ≤ 100 | 316 | 29 | 26, 29, 30 |

**hex-dark**: the player sees 62 tokens, the DM 200.

| measure | target | before | after | after, per run |
| --- | --- | --- | --- | --- |
| host: move + 5 views (ms) | ≤ 16 | 1,712 | 11.7 | 11.0, 12.0, 11.7 |
| host: partyVision, first look (ms) | | 128 | 12.7 | 12.3, 13.4, 12.7 |
| phone: pan (fps) | ≥ 30 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| phone: drag (fps) | ≥ 30 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| phone: zoom step frame (ms) | ≤ 33.3 | 31.2 | 32.9 | 34.0, 32.2, 32.9 |
| phone: zoom step, main thread (ms) | ≤ 33.3 | 28.8 | 29.1 | 29.3, 29.1, 28.7 |
| phone: move seen on the DM's map (ms) | ≤ 100 | 1,290 | 37 | 46, 34, 37 |
| phone: move, own sight redrawn (ms) | ≤ 200 | 1,174 | 87 | 87, 90, 74 |
| laptop: pan (fps) | ≥ 60 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| laptop: drag (fps) | ≥ 60 | 60.0 | 60.0 | 60.0, 60.0, 60.0 |
| laptop: zoom step frame (ms) | ≤ 16.7 | 67.3 | 48.6 | 48.6, 51.4, 48.1 |
| laptop: zoom step, main thread (ms) | ≤ 16.7 | 22.0 | 18.8 | 18.3, 19.0, 18.8 |
| laptop: DM's drop applied and painted (ms) | ≤ 100 | 1,300 | 29 | 36, 29, 28 |

### What this says about the gate

- **Pan and drag: met.** Panning and dragging a token hold 60 fps on both devices in every scene, before and after.
- **Moves: met, and this was the real bottleneck.** On big maps, the host's sight work made every move freeze the DM's page. A move on the hex map took 1.3 seconds to reach the DM and 1.2 seconds to come back to the player. Now every scene stays under 50 ms to the DM and under 90 ms for the round trip. The host's work per move is 0.6 to 12 ms, against 120 to 1,700 ms before.
- **Zoom steps: not met on this approximation.**
  - Phone, daylight map with all 193 tokens visible: a zoom step takes about 50 ms of main-thread time (two frames at 30 fps), before and after. Each step resizes, lays out and repaints every token on the map, including tokens off screen.
  - Phone, dark maps (50 to 60 tokens visible): steps fit in one frame.
  - Laptop: steps now take 16.5 to 19 ms of main-thread time (20 to 22 ms before). Their full frame time (28 to 49 ms) is mostly software rasterising, which a laptop's GPU does far faster.
  - Zoom is button presses, not continuous: a step drawn in two frames is visible but brief. Closing this fully means drawing tokens without per-token DOM layout (canvas, or the PixiJS renderer the architecture plans), or culling tokens that are off screen.

## What changed

**Host (`packages/table/src/map.ts`, `grid.ts`)**
- **Sight.** Squares that block sight (walls and closed doors) are kept in a typed array, built once per walls-and-doors revision. Before, every sample on every line of sight searched the wall and door lists.
- **Caches.** What each light lights and what each party token sees from a square are cached per map geometry. The geometry is identified by the walls and doors arrays, which every change replaces, since maps are never changed in place. A move recomputes only the moving token's sight (and its light, if it carries one). The other party tokens' sight comes from the cache.
- **Range.** Sight looks only at cells that could count: those within the explore radius, or on dark maps, lit cells and cells within darkvision. A light looks only within its reach. A step to a neighbour changes a cell's column and row by at most one on every grid, so a box of that reach holds every candidate.
- **Hex sight lines.** These look up cells with a locator that works out the grid's measurements once and makes no objects (`cellIndexLocator`).
- **Tiles.** The tiles a reveal lets through, and their versions, are worked out in one pass over the revealed cells. Before, every tile checked every cell. The result is cached per revealed list and shared by every audience. `tilePlan`, used when covering a tile, looks only at the cells near its tile.
- **`publicMap`.** Shares a dark map's seen squares between viewers of the same map, and uses sets instead of `includes` for revealed squares. `explore` does the same.
- **Tests.** `vision.test.ts` keeps the plain versions as references. It checks `partyVision`, `litCells`, `canSee`, the tile versions and what `publicMap` sends against them on random maps of every grid kind. It then plays 60 random changes on each map (moves, walls, doors, lights, torches, darkvision, the dark, the explore radius, reveals and a new grid), so the caches must notice each one.

**Map view (`apps/companion/src/components/MapView.tsx`, `styles.css`)**
- **Zoom.** Everything over the tiles (the SVG overlay, pins and tokens) is laid out in image pixels inside one layer, scaled with a CSS transform. A zoom step changes that transform and the tiles' sizes, and React re-renders nothing else.
  - Tiles stay in screen pixels, so neighbouring tiles still meet without a seam.
  - Token borders, shadows and smallest text, and pins, keep their size on screen through a `--k` variable, the zoom.
- **Memoisation.** Each layer (tiles, grid, fog, darkness, lights, walls, doors, pins) is built only when what it shows changes. Before, zooming, dragging, painting or measuring rebuilt all of them, including a loop over every cell for the DM's fog.
- **Tokens.** Each token is a memoised component, so a drag re-renders only the dragged token.
- **Fog and darkness.** Each is a single path, with neighbouring cells along a row merged into one outline (`cellsPath`). The area covered is unchanged. Square fog was one `<rect>` per hidden square and is now one path.
- **Hex grid.** Drawn in blocks of 8 by 8 hexes (`gridPaths`), so the browser skips the blocks it isn't drawing. The opaque lines are faded as one group, so the lines that neighbouring blocks share don't look brighter. This cut a laptop zoom step on the hex map from 67 to 49 ms.
- **Unit tests.** They check that the merged paths cover exactly the cells' own outlines, and that the blocks hold every hex outline exactly once.

**Unchanged.** What players receive, what they see, every rule and every existing test. One end-to-end check was made more exact: "no grid lines are drawn" now ignores the fog path, which on squares used to be `<rect>` elements.

Screenshots from `pnpm test:e2e` were compared pixel by pixel with the base. The maps differ only in anti-aliasing at the edges of tokens and lines, a fraction of a percent of pixels.

## Planned: drawing tokens without per-token layout

Tracked for later (owner decision, Nov 29, 2026). Zoom steps on a phone with every token in view still cost about two frames, because each of 200 tokens is its own element that is resized and repainted. The fix is to draw tokens on a canvas, or with the PixiJS renderer the architecture plans, keeping an accessible list of tokens for keyboard and screen-reader users, and to skip tokens that are off screen. Re-run `pnpm bench` before and after; the target is a zoom step inside one frame (≤ 33 ms of main-thread time on the throttled phone).
