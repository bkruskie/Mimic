import { srdContent as content } from "@mimicbox/ruleset-dnd5e";
import { describe, expect, it } from "vitest";
import { addArt, campaignImageIds, captionArt, createCampaign, displayView, exportCampaign, importCampaign, playerView, removeArt, sharedImageIds, showArt, shownArt, ART_MAX } from "./index.js";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const base = () => {
  let c = createCampaign({ id: "c", name: "The Sunken Bell", room: "r", key: "k" });
  c = addArt(c, { id: "a1", imageId: "img1", caption: "  The drowned chapel  " });
  c = addArt(c, { id: "a2", imageId: "img2", caption: "The bell" });
  return c;
};

describe("scene art", () => {
  it("goes up on the display one picture at a time, and comes down", () => {
    let c = base();
    expect(c.art![0]!.caption).toBe("The drowned chapel");
    expect(displayView(c, new Set(), content).art).toBeNull();
    c = showArt(c, "a1");
    expect(displayView(c, new Set(), content).art).toEqual({ imageId: "img1", caption: "The drowned chapel" });
    c = showArt(c, "a2");
    expect(shownArt(c)!.id).toBe("a2");
    expect(showArt(c, "missing")).toBe(c);
    c = captionArt(c, "a2", "The bell, cracked");
    expect(displayView(c, new Set(), content).art!.caption).toBe("The bell, cracked");
    expect(showArt(c, null).shownArtId).toBeNull();
    expect(removeArt(c, "a2").shownArtId).toBeNull();
  });

  it("never reaches players' devices", () => {
    const c = showArt(base(), "a1");
    expect(JSON.stringify(playerView(c, new Set(), content))).not.toContain("img1");
    expect(sharedImageIds(c)).not.toContain("img1");
    expect(campaignImageIds(c)).toEqual(["img1", "img2"]);
  });

  it("is capped", () => {
    let c = base();
    for (let i = 0; i < ART_MAX + 5; i++) c = addArt(c, { id: `x${i}`, imageId: `i${i}`, caption: "" });
    expect(c.art).toHaveLength(ART_MAX);
  });

  it("survives a backup, dropping pictures the file doesn't hold", () => {
    const c = showArt(base(), "a1");
    const file = exportCampaign(c, undefined, { img1: PNG });
    const back = importCampaign(JSON.parse(JSON.stringify(file)), content, { room: "r2", key: "k2" });
    expect(back.campaign.art!.map((a) => a.id)).toEqual(["a1"]);
    expect(back.campaign.shownArtId).toBe("a1");
    expect(back.images.img1).toBe(PNG);
  });
});
