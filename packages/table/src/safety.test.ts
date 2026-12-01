import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION, createCampaign, exportCampaign, handlePlayerMessage, importCampaign, playerView, setSafety, type HostCampaign } from "./index.js";
import { srdContent as content } from "@mimicbox/ruleset-dnd5e";

const v = PROTOCOL_VERSION;
let n = 0;
const newId = () => `s${++n}`;
function table(): HostCampaign {
  const c = createCampaign({ id: "c", name: "C", room: "r", key: "k" });
  return handlePlayerMessage(c, "alice", { t: "hello", v, invite: "k", playerName: "Alice" }, content, newId).campaign;
}
const xcard = (c: HostCampaign, from = "alice") => handlePlayerMessage(c, from, { t: "xcard", v, commandId: newId() }, content, newId);

describe("safety tools", () => {
  it("send players the lines and veils, and keep them in backups", () => {
    const c = setSafety(table(), { lines: "Spiders", veils: "Torture" });
    expect(playerView(c, new Set(["alice"]), content, "alice").find((m) => m.t === "safety")).toMatchObject({ lines: "Spiders", veils: "Torture", xcard: true });
    const back = importCampaign(JSON.parse(JSON.stringify(exportCampaign(c))), content, { room: "r", key: "k" }).campaign;
    expect(back.safety).toEqual({ lines: "Spiders", veils: "Torture", xcard: true });
  });
  it("the X-card tells the DM's side when, never who", () => {
    const r = xcard(table());
    expect(r.changed).toBe(true);
    expect(typeof r.campaign.xcardAt).toBe("string");
    expect(JSON.stringify(r.campaign.xcardAt)).not.toContain("alice");
    expect(JSON.stringify(exportCampaign(r.campaign))).not.toContain("xcardAt");
    expect(xcard(table(), "stranger").changed).toBe(false);
    expect(xcard(setSafety(table(), { xcard: false })).changed).toBe(false);
  });
});
