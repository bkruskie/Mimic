/**
 * Making the demo campaign on the DM's device: draws its maps and pictures in the browser, cuts the maps into
 * tiles, stores everything and saves the campaign. Loaded only when the DM asks for the demo, so neither the
 * studio's first load nor players' devices carry it.
 */
import { loadMonsters, newId } from "@mimicbox/ruleset-dnd5e";
import { randomSecret } from "@mimicbox/table";
import { cutMap, svgToJpeg } from "../../lib/mapImages";
import { relaysFromAddress, saveCampaign, saveImage, saveTiles, type StudioCampaign } from "../store";
import { buildDemoCampaign } from "./campaign";
import { artSvg, mapSvg } from "./draw";

export async function createDemoCampaign(): Promise<StudioCampaign> {
  let monsters;
  try {
    monsters = await loadMonsters();
  } catch {
    throw new Error("The demo campaign needs the monster list, which couldn't be loaded. Connect to the internet once and try again.");
  }
  const demo = buildDemoCampaign({ newId, room: randomSecret(), key: randomSecret(), monsters });
  for (const m of demo.maps) {
    const { tiles } = await cutMap(new File([mapSvg(m.layout)], `${m.layout.key}.svg`, { type: "image/svg+xml" }));
    await saveTiles(m.id, tiles);
  }
  const drawn = new Map<string, string>();
  for (const p of demo.pictures) {
    if (!drawn.has(p.art)) drawn.set(p.art, await svgToJpeg(artSvg(p.art)));
    await saveImage(p.id, drawn.get(p.art)!);
  }
  const campaign: StudioCampaign = { ...demo.campaign, relays: relaysFromAddress() };
  await saveCampaign(campaign);
  return campaign;
}
