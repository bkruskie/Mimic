/**
 * Play → Table display: pictures to put up on the table display (scene art), and a second display window.
 * The art never reaches players' devices: only the display shows it, and only while it is up.
 */
import { newId } from "@mimicbox/ruleset-dnd5e";
import { addArt, ART_CAPTION_MAX, ART_MAX, captionArt, removeArt, showArt, type ArtPiece } from "@mimicbox/table";
import { useRef, useState } from "react";
import { scaleHandoutImage } from "../lib/mapImages";
import { StoredImage } from "./pictures";
import { deleteImage, saveImage } from "./store";
import type { StudioCampaign } from "./store";

type Update = (fn: (c: StudioCampaign) => StudioCampaign) => void;

let extraDisplays = 0;

export function TableArt({ campaign, update }: { campaign: StudioCampaign; update: Update }) {
  const art = campaign.art ?? [];
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = art.find((a) => a.id === campaign.shownArtId) ?? null;

  return (
    <section className="section table-art" aria-label="Table display">
      <div className="spread">
        <h2>Table display</h2>
        <button
          className="btn btn-quiet"
          title="Each display window picks its own layout, so one screen can show the map and another the party."
          onClick={() => window.open(`display.html#${campaign.id}`, `mimicbox-display-${campaign.id}-${++extraDisplays}`)}
        >
          Open another display
        </button>
      </div>
      {shown ? (
        <div className="row art-showing">
          <span className="grow">
            Showing <strong>{shown.caption || "a picture"}</strong> over the map.
          </span>
          <button className="btn btn-primary" onClick={() => update((c) => ({ ...c, ...showArt(c, null) }))}>
            Back to the map
          </button>
        </div>
      ) : (
        art.length > 0 && <p className="muted small">Tap a picture to put it up on the table display, over the map. Players' own devices never get it.</p>
      )}
      {art.length > 0 && (
        <ul className="art-grid" aria-label="Pictures for the table">
          {art.map((a) => (
            <ArtCard key={a.id} piece={a} shown={a.id === shown?.id} update={update} />
          ))}
        </ul>
      )}
      <div className="row">
        <button className="btn" disabled={busy || art.length >= ART_MAX} onClick={() => input.current?.click()}>
          {busy ? "Adding the picture…" : art.length ? "Add a picture" : "Add a picture for the table"}
        </button>
        {art.length === 0 && <span className="muted small">Scene art for the display: a tavern, a storm, a villain's face.</span>}
      </div>
      {error && <p className="notice small">{error}</p>}
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-label="Picture for the table display"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setBusy(true);
          setError(null);
          try {
            const imageId = newId();
            await saveImage(imageId, await scaleHandoutImage(file));
            const caption = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
            update((c) => ({ ...c, ...addArt(c, { id: newId(), imageId, caption }) }));
          } catch (err) {
            setError(`Couldn't add that picture (${(err as Error).message}). Try a JPEG, PNG or WebP image.`);
          } finally {
            setBusy(false);
          }
        }}
      />
    </section>
  );
}

function ArtCard({ piece, shown, update }: { piece: ArtPiece; shown: boolean; update: Update }) {
  const [caption, setCaption] = useState(piece.caption);
  const [confirm, setConfirm] = useState(false);
  return (
    <li className={shown ? "art-card shown" : "art-card"}>
      <button className="art-thumb" aria-pressed={shown} aria-label={shown ? `${piece.caption || "Picture"}, on the display` : `Show ${piece.caption || "picture"} on the display`} onClick={() => update((c) => ({ ...c, ...showArt(c, shown ? null : piece.id) }))}>
        <StoredImage id={piece.imageId} alt="" />
      </button>
      <input
        className="input input-small"
        value={caption}
        maxLength={ART_CAPTION_MAX}
        aria-label="Caption"
        placeholder="No caption"
        onChange={(e) => setCaption(e.target.value)}
        onBlur={() => caption !== piece.caption && update((c) => ({ ...c, ...captionArt(c, piece.id, caption) }))}
      />
      {confirm ? (
        <button
          className="btn btn-danger input-small"
          onClick={() => {
            update((c) => ({ ...c, ...removeArt(c, piece.id) }));
            void deleteImage(piece.imageId);
          }}
        >
          Remove it
        </button>
      ) : (
        <button className="btn btn-quiet input-small" aria-label={`Remove ${piece.caption || "picture"}`} onClick={() => setConfirm(true)}>
          Remove
        </button>
      )}
    </li>
  );
}
