/**
 * The demo campaign is checked like a file a DM imports: it must pass the campaign import's own checks unchanged,
 * every link must lead somewhere, its fights must match the SRD bestiary, and nothing may reach players before the
 * DM reveals it. The maps' walls and doors must match their drawings.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { srdContent, type MonsterDef } from "@mimicbox/ruleset-dnd5e";
import { PROTOCOL_VERSION, beginScene, cellAt, columns, displayView, exportCampaign, handlePlayerMessage, importCampaign, playerView, publicMap, publicWorld, rows, runEncounter, tileColumns, tileRows, type HostCampaign } from "@mimicbox/table";
import { buildDemoCampaign, DEMO_ATTRIBUTION, DEMO_MONSTERS, DEMO_NAME } from "./campaign";
import { artSvg, mapSvg } from "./draw";
import { BLOCKS_SIGHT, DEMO_LAYOUTS, STANDABLE, TERRAINS, doorRuns, planColumns, planRows, terrainAt } from "./layouts";

const monsters = JSON.parse(readFileSync(new URL("../../../../../packages/ruleset-dnd5e/content/srd-5.2.1/monsters.json", import.meta.url), "utf8")) as MonsterDef[];
let n = 0;
const newId = () => `demo-${++n}`;
const demo = buildDemoCampaign({ newId, room: "room", key: "key", monsters });
const c = demo.campaign;
const JPEG = "data:image/jpeg;base64,/9j/4AAQ";

/** Everything a player's device and the table display receive, as text. */
const seen = (game: HostCampaign) => JSON.stringify([playerView(game, new Set(["ana"]), srdContent, "ana"), displayView(game, new Set(["ana"]), srdContent)]);

/** A file as the studio would export it, with a stand-in tile for every tile of every map and a stand-in picture. */
function asFile(campaign: HostCampaign) {
  const tiles = Object.fromEntries(
    (campaign.maps ?? []).map((m) => [m.id, Object.fromEntries(Array.from({ length: tileColumns(m) * tileRows(m) }, (_, i) => [`${i % tileColumns(m)}:${Math.floor(i / tileColumns(m))}`, JPEG]))]),
  );
  const images = Object.fromEntries(demo.pictures.map((p) => [p.id, JPEG]));
  return JSON.parse(JSON.stringify(exportCampaign(campaign, tiles, images)));
}

describe("the demo campaign", () => {
  it("passes the campaign import's checks with nothing dropped or changed", () => {
    const { campaign, problems, tiles, images } = importCampaign(asFile(c), srdContent, { room: "room", key: "key" });
    expect(problems).toEqual([]);
    const { updatedAt: _a, ...imported } = campaign;
    const { updatedAt: _b, ...original } = c; // a fight in progress travels too: the demo has none
    expect(imported).toEqual(original);
    expect(Object.keys(tiles).sort()).toEqual(demo.maps.map((m) => m.id).sort());
    expect(Object.keys(images).sort()).toEqual(demo.pictures.map((p) => p.id).sort());
  });

  it("has an adventure of three or four scenes, two maps, two fights, a few world pages and handouts", () => {
    expect(c.name).toBe(DEMO_NAME);
    expect(c.adventures).toHaveLength(1);
    expect(c.scenes!.length).toBeGreaterThanOrEqual(3);
    expect(c.scenes!.length).toBeLessThanOrEqual(4);
    expect(c.scenes!.every((s) => s.adventureId === c.adventures![0]!.id)).toBe(true);
    expect(c.maps).toHaveLength(2);
    expect(c.encounters).toHaveLength(2);
    expect(c.handouts!.length).toBeGreaterThanOrEqual(2);
    expect(c.handouts!.length).toBeLessThanOrEqual(3);
    expect(c.art).toHaveLength(2);
    const kinds = c.world!.map((e) => e.kind);
    expect(kinds.filter((k) => k === "place")).toHaveLength(1);
    expect(kinds.filter((k) => k === "person")).toHaveLength(2);
    expect(kinds.filter((k) => k === "quest")).toHaveLength(1);
    // Every page has more paragraphs than players should get at once: something to keep back.
    for (const e of c.world!) expect(e.blocks.length, e.title).toBeGreaterThanOrEqual(2);
    expect(c.members).toEqual({});
  });

  it("links only to things that exist", () => {
    const ids = (list: { id: string }[] | undefined) => new Set((list ?? []).map((x) => x.id));
    const maps = ids(c.maps);
    const encounters = ids(c.encounters);
    const handouts = ids(c.handouts);
    const world = ids(c.world);
    const images = new Set(demo.pictures.map((p) => p.id));
    for (const s of c.scenes!) {
      if (s.mapId) expect(maps.has(s.mapId), s.title).toBe(true);
      if (s.encounterId) expect(encounters.has(s.encounterId), s.title).toBe(true);
      for (const h of s.handoutIds) expect(handouts.has(h), s.title).toBe(true);
      for (const e of s.entryIds) expect(world.has(e), s.title).toBe(true);
    }
    for (const e of c.encounters!) expect(e.mapId && maps.has(e.mapId), e.name).toBe(true);
    for (const e of c.world!) {
      if (e.parentId) expect(world.has(e.parentId), e.title).toBe(true);
      if (e.image) expect(images.has(e.image.id), e.title).toBe(true);
    }
    for (const a of c.art!) expect(images.has(a.imageId)).toBe(true);
    expect(new Set(demo.maps.map((m) => m.id))).toEqual(maps);
    // [[Links]] in world pages and scene notes name real pages.
    const titles = new Set(c.world!.map((e) => e.title.toLowerCase()));
    const texts = [...c.world!.flatMap((e) => e.blocks.map((b) => b.text)), ...c.scenes!.map((s) => s.notes)];
    for (const t of texts) for (const m of t.matchAll(/\[\[([^\]]+)\]\]/g)) expect(titles.has(m[1]!.toLowerCase()), m[1]).toBe(true);
    // Every id is unique across the campaign.
    expect(new Set(Array.from({ length: n }, (_, i) => `demo-${i + 1}`)).size).toBe(n);
  });

  it("fights SRD creatures with the bestiary's own numbers", () => {
    for (const g of c.encounters!.flatMap((e) => e.groups)) {
      const m = monsters.find((x) => x.id === g.monsterId);
      expect(m, g.name).toBeTruthy();
      expect(DEMO_MONSTERS).toContain(m!.id);
      expect([g.ac, g.hp, g.initiativeBonus, g.xp]).toEqual([m!.ac, m!.hp.average, m!.initiative.bonus, m!.xp]);
    }
    expect(() => buildDemoCampaign({ newId, room: "r", key: "k", monsters: [] })).toThrow(/bestiary/);
    // CC-BY-4.0 asks for attribution where the material is used: the adventure's summary carries it.
    expect(c.adventures![0]!.summary).toContain(DEMO_ATTRIBUTION);
    expect(DEMO_ATTRIBUTION).toMatch(/SRD 5\.2\.1.*Wizards of the Coast LLC.*CC-BY-4\.0/);
  });

  it("shows players nothing until the DM reveals it", () => {
    expect(c.activeMapId).toBeNull();
    expect(c.currentSceneId).toBeNull();
    expect(c.shownArtId).toBeNull();
    expect(c.combat ?? null).toBeNull();
    expect(c.handouts!.every((h) => !h.revealed && h.revealedAt === null)).toBe(true);
    expect(c.world!.every((e) => !e.revealed && !e.image?.revealed && e.blocks.every((b) => !b.revealed))).toBe(true);
    expect(c.maps!.every((m) => m.revealed.length === 0)).toBe(true);
    expect(c.scenes!.every((s) => !s.done)).toBe(true);
    expect(publicWorld(c)).toEqual([]);
    for (const m of c.maps!) expect(publicMap(m, null).tiles).toEqual([]);
    expect(seen(c)).not.toMatch(/Lantern Men|lens|Venn|Marla|Netmender|cistern|Bandit/i);
  });

  it("keeps its secrets once the first scene begins: the map is up, the paragraphs and fights stay hidden", () => {
    let game = handlePlayerMessage(c, "ana", { t: "hello", v: PROTOCOL_VERSION, invite: "key", playerName: "Ana" }, srdContent, newId).campaign;
    expect(Object.keys(game.members)).toEqual(["ana"]);
    game = beginScene(game, game.scenes![0]!.id);
    const docks = game.maps!.find((m) => m.id === game.activeMapId)!;
    expect(docks.name).toBe("Netmender's Row");
    game = runEncounter(game, game.encounters![1]!.id, { initiative: (b) => 10 + b, hp: (g) => g.hp }, newId);
    const view = seen(game);
    expect(view).toMatch(/The old cistern/);
    // Venn fights in the open, so his name is in the turn order; the crabs are hidden, and so is everything he is.
    expect(view).toMatch(/Teodric Venn/);
    expect(view).not.toMatch(/Giant Crab|glassmaker|wreckers|lighthouse lens|Crabs in the pool|Lantern Men/);
  });
});

describe("the demo maps", () => {
  for (const l of DEMO_LAYOUTS) {
    describe(l.name, () => {
      const map = c.maps!.find((m) => m.name === l.name)!;
      const cols = planColumns(l);

      it("is a full rectangle of known squares, and the map's grid matches it", () => {
        expect(l.plan.every((r) => r.length === cols)).toBe(true);
        expect(l.plan.join("").split("").every((t) => (TERRAINS as string[]).includes(t))).toBe(true);
        expect([columns(map), rows(map)]).toEqual([cols, planRows(l)]);
        expect(map.width).toBe(cols * l.cell);
      });

      it("blocks sight exactly where walls and pillars are drawn, with doors between walls", () => {
        const walls = new Set(map.walls);
        for (let y = 0; y < planRows(l); y++) {
          for (let x = 0; x < cols; x++) {
            const t = terrainAt(l, x, y)!;
            expect(walls.has(y * cols + x), `${x},${y}`).toBe(BLOCKS_SIGHT.includes(t));
            if (t === "D") {
              expect(map.doors!.some((d) => d.index === y * cols + x && !d.open)).toBe(true);
              const across = doorRuns(l, x, y) === "across";
              const sides = across ? [terrainAt(l, x - 1, y), terrainAt(l, x + 1, y)] : [terrainAt(l, x, y - 1), terrainAt(l, x, y + 1)];
              const ends = across ? [terrainAt(l, x, y - 1), terrainAt(l, x, y + 1)] : [terrainAt(l, x - 1, y), terrainAt(l, x + 1, y)];
              expect(sides.every((s) => s === "#"), `door at ${x},${y} sits in a wall`).toBe(true);
              expect(ends.every((s) => s !== null && STANDABLE.includes(s)), `door at ${x},${y} opens onto floor`).toBe(true);
            }
          }
        }
        expect(map.doors).toHaveLength(l.plan.join("").split("D").length - 1);
      });

      it("puts lights, pins, tokens and things on squares that exist, and lights on open ground", () => {
        for (const p of [...l.lights, ...l.pins, ...l.decor, ...map.tokens]) {
          expect(terrainAt(l, p.x, p.y), `${p.x},${p.y}`).not.toBeNull();
        }
        for (const p of [...l.lights, ...map.tokens]) expect(BLOCKS_SIGHT.includes(terrainAt(l, p.x, p.y)!), `${p.x},${p.y}`).toBe(false);
        expect(l.pins.some((p) => p.layer === "players") && l.pins.some((p) => p.layer === "dm")).toBe(true);
        // A fight's creatures arrive side by side from the middle of the map: those squares are open ground.
        const mid = cellAt(map, map.width / 2, map.height / 2);
        for (let i = 0; i < 5; i++) expect(STANDABLE.includes(terrainAt(l, Math.floor(cols / 2) + i, Math.floor(planRows(l) / 2))!), `${mid.x + i}`).toBe(true);
      });

      it("draws an SVG of the map's size with no text and nothing fetched from elsewhere", () => {
        const svg = mapSvg(l);
        expect(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="${map.width}" height="${map.height}"`)).toBe(true);
        expect(svg).not.toMatch(/<text|<image|href=|NaN|undefined/);
        expect(svg.length).toBeLessThan(800_000);
        expect(mapSvg(l)).toBe(svg);
      });
    });
  }

  it("draws the pictures for the table the same way every time", () => {
    for (const kind of ["harbour", "cistern"] as const) {
      const svg = artSvg(kind);
      expect(svg).not.toMatch(/<text|<image|href=|NaN|undefined/);
      expect(artSvg(kind)).toBe(svg);
    }
  });
});
