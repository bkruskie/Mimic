/**
 * Pictures for the table: scene art the DM puts up on the table display (a tavern, a storm, a villain's face).
 * They are only ever shown on the display, never sent to players' devices, and only while the DM shows one.
 */
import type { HostCampaign } from "./host.js";

export interface ArtPiece {
  id: string;
  imageId: string;
  caption: string;
}

export const ART_CAPTION_MAX = 80;
export const ART_MAX = 60;

const artOf = (c: HostCampaign): ArtPiece[] => c.art ?? [];
const touch = (c: HostCampaign): HostCampaign => ({ ...c, updatedAt: new Date().toISOString() });

export function addArt(c: HostCampaign, piece: ArtPiece): HostCampaign {
  if (artOf(c).length >= ART_MAX) return c;
  return touch({ ...c, art: [...artOf(c), { ...piece, caption: piece.caption.trim().slice(0, ART_CAPTION_MAX) }] });
}

export function captionArt(c: HostCampaign, id: string, caption: string): HostCampaign {
  return touch({ ...c, art: artOf(c).map((a) => (a.id === id ? { ...a, caption: caption.trim().slice(0, ART_CAPTION_MAX) } : a)) });
}

export function removeArt(c: HostCampaign, id: string): HostCampaign {
  return touch({ ...c, art: artOf(c).filter((a) => a.id !== id), shownArtId: c.shownArtId === id ? null : c.shownArtId ?? null });
}

/** Puts a picture up on the table display, or takes it down with null. */
export function showArt(c: HostCampaign, id: string | null): HostCampaign {
  if (id !== null && !artOf(c).some((a) => a.id === id)) return c;
  return touch({ ...c, shownArtId: id });
}

export function shownArt(c: HostCampaign): ArtPiece | null {
  return artOf(c).find((a) => a.id === c.shownArtId) ?? null;
}

/** Pictures from a backup file; `keepImage` says whether the file holds the picture itself. */
export function readArt(raw: unknown, keepImage: (id: string) => boolean): ArtPiece[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw
    .filter((a): a is Record<string, unknown> => typeof a === "object" && a !== null && !Array.isArray(a))
    .flatMap((a) => {
      if (typeof a.id !== "string" || seen.has(a.id) || typeof a.imageId !== "string" || a.imageId.length > 64 || !keepImage(a.imageId)) return [];
      seen.add(a.id);
      return [{ id: a.id, imageId: a.imageId, caption: typeof a.caption === "string" ? a.caption.trim().slice(0, ART_CAPTION_MAX) : "" }];
    })
    .slice(0, ART_MAX);
}
