import { srdContent as content } from "@mimicbox/ruleset-dnd5e";
import { describe, expect, it } from "vitest";
import { FIGURES, addMap, createCampaign, exportCampaign, figureForType, importCampaign, isFigure, playerView } from "./index.js";

describe("token figures", () => {
  it("come from a creature's type, with or without its tags", () => {
    expect(figureForType("Humanoid (Goblinoid)")).toBe("humanoid");
    expect(figureForType("Swarm of Tiny Beasts")).toBe("beast");
    expect(figureForType("Fiend (Demon)")).toBe("fiend");
    expect(figureForType("Undead")).toBe("undead");
    expect(figureForType("Vehicle")).toBeUndefined();
    expect(figureForType(undefined)).toBeUndefined();
    for (const f of FIGURES) expect(figureForType(f[0]!.toUpperCase() + f.slice(1))).toBe(f);
  });

  it("travel in campaign backups, and anything that isn't one is dropped", () => {
    let c = createCampaign({ id: "c", name: "Docks", room: "r", key: "k" });
    c = addMap(c, {
      id: "m",
      name: "Docks",
      width: 400,
      height: 400,
      grid: { size: 100, offsetX: 0, offsetY: 0 },
      revealed: [0, 1, 2, 3],
      tokens: [
        { id: "crab", name: "Giant Crab", x: 0, y: 0, memberId: null, hidden: false, color: "#D9476B", figure: "beast" },
        { id: "odd", name: "Odd", x: 1, y: 0, memberId: null, hidden: false, color: "#D9476B", figure: "kraken" as never },
      ],
    });
    const file = JSON.parse(JSON.stringify(exportCampaign(c)));
    delete file.checksum; // the odd figure was put in by hand
    const tokens = importCampaign(file, content, { room: "r2", key: "k2" }).campaign.maps![0]!.tokens;
    expect(tokens.find((t) => t.id === "crab")!.figure).toBe("beast");
    expect(tokens.find((t) => t.id === "odd")).not.toHaveProperty("figure");
    expect(isFigure("beast")).toBe(true);
    expect(isFigure("kraken")).toBe(false);
  });

  it("reach players with the tokens they can see", () => {
    let c = createCampaign({ id: "c", name: "Docks", room: "r", key: "k" });
    c = addMap(c, { id: "m", name: "Docks", width: 400, height: 400, grid: { size: 100, offsetX: 0, offsetY: 0 }, revealed: [0], tokens: [{ id: "crab", name: "Giant Crab", x: 0, y: 0, memberId: null, hidden: false, color: "#D9476B", figure: "beast" }] });
    c = { ...c, activeMapId: "m" };
    expect(JSON.stringify(playerView(c, new Set(), content, "alice"))).toContain('"figure":"beast"');
  });
});
