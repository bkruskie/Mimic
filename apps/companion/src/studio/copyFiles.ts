/**
 * Storing the files a copy needs: map tiles, pictures and sound files under their new ids. Used when copying to
 * another campaign, saving to the library, adding from it and importing a library file. Files go first and the
 * campaign or library is saved after, so a failure adds nothing.
 */
import type { ArtPiece, Handout, LibraryCount } from "@mimicbox/table";
import { loadImage, loadSound, loadTiles, saveImage, saveSound, saveTiles } from "./store";

interface Plan {
  tiles: { from: string; to: string }[];
  images: { from: string; to: string }[];
  sounds: { from: string; to: string }[];
  copied: LibraryCount;
  dropped: string[];
}

/** Where the files come from: this computer's storage, or a library file being imported. */
export interface FileSource {
  tiles?: Record<string, Record<string, string>>;
  images?: Record<string, string>;
}

/**
 * Stores the plan's files, then drops what is nothing without its file (a picture for the table, a sound) and
 * says so. Returns the result to save, the count actually copied, and every note for the DM.
 */
export async function storeCopies<T extends { art?: ArtPiece[]; sounds?: { id: string; name: string }[]; handouts?: Handout[] }>(plan: Plan, result: T, file?: FileSource): Promise<{ value: T; count: LibraryCount; dropped: string[] }> {
  for (const t of plan.tiles) {
    const tiles = file ? new Map(Object.entries(file.tiles?.[t.from] ?? {})) : await loadTiles(t.from);
    if (tiles.size) await saveTiles(t.to, tiles);
  }
  const lost = new Set<string>();
  for (const i of plan.images) {
    const data = file ? file.images?.[i.from] : await loadImage(i.from);
    if (data) await saveImage(i.to, data);
    else lost.add(i.to);
  }
  let value = result;
  const dropped = [...plan.dropped];
  for (const a of (value.art ?? []).filter((x) => lost.has(x.imageId))) {
    dropped.push(`${a.caption || "A picture for the table"} wasn't copied: its picture isn't on this computer any more.`);
    value = { ...value, art: (value.art ?? []).filter((x) => x.id !== a.id) };
  }
  // A handout keeps its text when a picture or a PDF page is missing, and loses only what is gone.
  if (lost.size && value.handouts?.some((h) => (h.imageId && lost.has(h.imageId)) || h.pages?.some((p) => lost.has(p)))) {
    value = {
      ...value,
      handouts: value.handouts.map((h) => {
        const pages = h.pages?.filter((p) => !lost.has(p));
        const next: Handout = { ...h, imageId: h.imageId && lost.has(h.imageId) ? null : (h.imageId ?? null) };
        if (pages?.length) next.pages = pages;
        else delete next.pages;
        return next;
      }),
    };
  }
  for (const s of plan.sounds) {
    const blob = await loadSound(s.from);
    if (blob) await saveSound(s.to, blob);
    else {
      const track = (value.sounds ?? []).find((x) => x.id === s.to);
      dropped.push(`${track?.name ?? "A sound"} wasn't copied: its sound file isn't on this computer any more.`);
      value = { ...value, sounds: (value.sounds ?? []).filter((x) => x.id !== s.to) };
    }
  }
  const count = {
    ...plan.copied,
    art: plan.copied.art - (result.art ?? []).length + (value.art ?? []).length,
    sounds: plan.copied.sounds - (result.sounds ?? []).length + (value.sounds ?? []).length,
  };
  return { value, count, dropped };
}

/** Tells other studio tabs that a campaign changed under them. */
export function announceChange(id: string, channelName: string) {
  if (!globalThis.BroadcastChannel) return;
  const channel = new BroadcastChannel(channelName);
  channel.postMessage({ t: "campaign-changed", id });
  channel.close();
}
