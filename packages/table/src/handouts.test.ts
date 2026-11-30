import { srdContent as content } from "@mimicbox/ruleset-dnd5e";
import { describe, expect, it } from "vitest";
import {
  campaignImageIds,
  copyToCampaign,
  createCampaign,
  displayView,
  emptyLibrary,
  emptyPick,
  exportCampaign,
  exportLibrary,
  importCampaign,
  importLibrary,
  libraryAsCampaign,
  libraryImageIds,
  parseHostMessage,
  playerView,
  removeFromLibrary,
  revealedHandouts,
  saveHandout,
  saveToLibrary,
  setHandoutRevealed,
  sharedImageIds,
  HANDOUT_PAGES_MAX,
  type HostCampaign,
} from "./index.js";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function campaign() {
  let c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "r", key: "k" });
  c = saveHandout(c, { id: "letter", title: "The ferryman's letter", body: "Meet me at the docks.", imageId: "img-letter" });
  c = saveHandout(c, { id: "chart", title: "Smuggler's chart", body: "X marks the vault.", imageId: "img-chart" });
  return setHandoutRevealed(c, "letter", true);
}

describe("handout pictures", () => {
  it("name only the pictures of shown handouts", () => {
    const c = campaign();
    expect(revealedHandouts(c).map((h) => h.imageId)).toEqual(["img-letter"]);
    const wire = JSON.stringify(playerView(c, new Set(), content, "alice"));
    expect(wire).toContain("img-letter");
    expect(wire).not.toContain("img-chart");
  });

  it("keep a handout's picture when its text is edited, and drop it when asked", () => {
    let c = saveHandout(campaign(), { id: "letter", title: "The ferryman's letter", body: "Meet me at dawn.", imageId: "img-letter" });
    expect(c.handouts!.find((h) => h.id === "letter")).toMatchObject({ imageId: "img-letter", revealed: true });
    c = saveHandout(c, { id: "letter", title: "The ferryman's letter", body: "Meet me at dawn.", imageId: null });
    expect(revealedHandouts(c)[0]!.imageId).toBeNull();
  });

  it("travel in campaign backups, and a missing or broken picture leaves the text", () => {
    const file = JSON.parse(JSON.stringify(exportCampaign(campaign(), {}, { "img-letter": PNG, "img-chart": "data:text/html;base64,PGI+" })));
    delete file.checksum; // edited below, like a hand-made file: no checksum to match
    const back = importCampaign(file, content, { room: "r2", key: "k2" });
    expect(back.images).toEqual({ "img-letter": PNG });
    expect(back.campaign.handouts!.find((h) => h.id === "letter")!.imageId).toBe("img-letter");
    expect(back.campaign.handouts!.find((h) => h.id === "chart")).toMatchObject({ imageId: null, body: "X marks the vault." });
  });

  it("accept only image data over the wire", () => {
    expect(parseHostMessage({ t: "image", v: 1, id: "img-letter", data: PNG })).not.toBeNull();
    expect(parseHostMessage({ t: "image", v: 1, id: "img-letter", data: "javascript:alert(1)" })).toBeNull();
  });
});

describe("PDF handouts", () => {
  const pdfCampaign = () => {
    let c = createCampaign({ id: "camp", name: "The Sunken Bell", room: "r", key: "k" });
    c = saveHandout(c, { id: "key", title: "Map key", body: "", imageId: null, pages: ["p1", "p2", "p3"] });
    c = saveHandout(c, { id: "ledger", title: "The cult's ledger", body: "", imageId: null, pages: ["secret-1", "secret-2"] });
    return setHandoutRevealed(c, "key", true);
  };
  const files = { p1: PNG, p2: PNG, p3: PNG, "secret-1": PNG, "secret-2": PNG };

  it("keep their pages in order, once each, up to the limit", () => {
    const many = Array.from({ length: HANDOUT_PAGES_MAX + 5 }, (_, i) => `p${i}`);
    const c = saveHandout(createCampaign({ id: "c", name: "C", room: "r", key: "k" }), { id: "h", title: "Long", body: "", imageId: null, pages: ["b", "a", "b", ...many] });
    expect(c.handouts![0]!.pages!.slice(0, 3)).toEqual(["b", "a", "p0"]);
    expect(c.handouts![0]!.pages).toHaveLength(HANDOUT_PAGES_MAX);
  });

  it("keep their pages when the text is edited, and drop them when asked", () => {
    let c = saveHandout(pdfCampaign(), { id: "key", title: "Map key", body: "Read it aloud.", imageId: null });
    expect(c.handouts!.find((h) => h.id === "key")!.pages).toEqual(["p1", "p2", "p3"]);
    c = saveHandout(c, { id: "key", title: "Map key", body: "", imageId: null, pages: [] });
    expect(c.handouts!.find((h) => h.id === "key")).not.toHaveProperty("pages");
    expect(revealedHandouts(c)[0]).not.toHaveProperty("pages");
  });

  it("name their pages to players and the display only once shown", () => {
    const c = pdfCampaign();
    expect(revealedHandouts(c)[0]!.pages).toEqual(["p1", "p2", "p3"]);
    expect(sharedImageIds(c)).toEqual(["p1", "p2", "p3"]);
    const wire = JSON.stringify([playerView(c, new Set(), content, "alice"), displayView(c, new Set(), content)]);
    expect(wire).toContain('"pages":["p1","p2","p3"]');
    expect(wire).not.toContain("secret-");
    expect(sharedImageIds(setHandoutRevealed(c, "key", false))).toEqual([]);
    // Every page is the DM's, for backups and co-DMs.
    expect(campaignImageIds(c)).toEqual(["p1", "p2", "p3", "secret-1", "secret-2"]);
  });

  it("travel in backups with their pages, and a page missing from the file is left out", () => {
    const file = JSON.parse(JSON.stringify(exportCampaign(pdfCampaign(), {}, { ...files, p2: "data:application/pdf;base64,JVBERi0=" })));
    delete file.checksum; // edited above: no checksum to match
    const back = importCampaign(file, content, { room: "r2", key: "k2" });
    expect(back.campaign.handouts!.find((h) => h.id === "key")!.pages).toEqual(["p1", "p3"]);
    expect(back.campaign.handouts!.find((h) => h.id === "ledger")!.pages).toEqual(["secret-1", "secret-2"]);
    expect(Object.keys(back.images).sort()).toEqual(["p1", "p3", "secret-1", "secret-2"]);
    // Nothing in a backup but pictures: a file can't slip a PDF in as a page.
    expect(Object.values(back.images).every((d) => d.startsWith("data:image/"))).toBe(true);
  });

  it("are copied to another campaign hidden, with every page under a new id", () => {
    let n = 0;
    const target = createCampaign({ id: "other", name: "The Salt Road", room: "r", key: "k" });
    const r = copyToCampaign(pdfCampaign(), target, { ...emptyPick(), handouts: ["key"] }, () => `n${++n}`);
    const copy = r.campaign.handouts![0]!;
    expect(copy).toMatchObject({ title: "Map key", revealed: false });
    expect(copy.pages).toHaveLength(3);
    expect(r.images.map((i) => i.from)).toEqual(["p1", "p2", "p3"]);
    expect(r.images.map((i) => i.to)).toEqual(copy.pages);
  });

  it("go into the DM's library and its file with their pages, and removing one names its pages to delete", () => {
    let n = 0;
    const saved = saveToLibrary(emptyLibrary(), pdfCampaign() as HostCampaign, { ...emptyPick(), handouts: ["key"] }, () => `n${++n}`);
    const lib = saved.library;
    const pages = lib.handouts[0]!.pages!;
    expect(pages).toHaveLength(3);
    expect(libraryImageIds(lib)).toEqual(pages);
    const images = Object.fromEntries(pages.map((p) => [p, PNG]));
    const back = importLibrary(JSON.parse(JSON.stringify(exportLibrary(lib, {}, images))));
    expect(back.library.handouts[0]!.pages).toEqual(pages);
    expect(Object.keys(back.images)).toEqual(pages);
    // Adding it from the library to a campaign brings the pages too.
    const added = copyToCampaign(libraryAsCampaign(lib), createCampaign({ id: "x", name: "X", room: "r", key: "k" }), { ...emptyPick(), handouts: [lib.handouts[0]!.id] }, () => `n${++n}`);
    expect(added.campaign.handouts![0]!.pages).toHaveLength(3);
    expect(added.images.map((i) => i.from)).toEqual(pages);
    expect(removeFromLibrary(lib, { ...emptyPick(), handouts: [lib.handouts[0]!.id] }).images).toEqual(pages);
  });
});
