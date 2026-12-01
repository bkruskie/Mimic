import { describe, expect, it } from "vitest";
import { addMap, createCampaign, exportCampaign, importCampaign, parseMadePlan, playerView, setActiveMap, type MapScene } from "./index.js";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";

const plan = ["#####", "#===#", "##D##"];
const made = { look: "town" as const, plan, decor: [{ kind: "table", x: 2, y: 1 }, { kind: "boat", x: 0, y: 0, w: 4, h: 2, turn: 1 as const }] };

describe("a made map's plan", () => {
  it("is rows of plan letters, all one width, with things placed inside it", () => {
    expect(parseMadePlan(made)).toEqual(made);
    expect(parseMadePlan({ ...made, plan: ["###", "##"] })).toBeNull();
    expect(parseMadePlan({ ...made, plan: ["#X#"] })).toBeNull();
    expect(parseMadePlan({ ...made, plan: ["gsnl"] })?.plan).toEqual(["gsnl"]);
    expect(parseMadePlan({ ...made, look: "space" })).toBeNull();
    expect(parseMadePlan({ ...made, plan: Array.from({ length: 81 }, () => "#") })).toBeNull();
    expect(parseMadePlan({ ...made, decor: [{ kind: "table", x: 9, y: 0 }, { kind: "<script>", x: 0, y: 0 }, { kind: "crate", x: 1, y: 1 }] })!.decor).toEqual([{ kind: "crate", x: 1, y: 1 }]);
  });
  it("goes into a backup and back with its map, and never reaches players", () => {
    let c = createCampaign({ id: "c", name: "C", room: "r", key: "k" });
    const map: MapScene = { id: "m", name: "Den", width: 320, height: 192, grid: { size: 64, offsetX: 0, offsetY: 0, kind: "square" }, revealed: [0, 1, 2], tokens: [], walls: [0, 1], made };
    c = setActiveMap(addMap(c, map), "m");
    const back = importCampaign(JSON.parse(JSON.stringify(exportCampaign(c))), content, { room: "r", key: "k" }).campaign;
    expect(back.maps![0]!.made).toEqual(made);
    expect(JSON.stringify(playerView(c, new Set(), content, null))).not.toContain("#===#");
  });
});
