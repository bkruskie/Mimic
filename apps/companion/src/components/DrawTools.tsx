/**
 * The Draw and Note tools' controls, for players, the DM and co-DMs: the colour and width of the next line or note,
 * the note's words, taking back the last of your own, and clearing. Drawing happens on the map (MapView).
 */
import { DRAW_COLOURS, DRAW_TEXT_MAX, DRAW_WIDTHS } from "@mimicbox/table";

const COLOUR_NAMES: Record<string, string> = { "#f2c14e": "Gold", "#e4572e": "Red", "#4ea8de": "Blue", "#7bd389": "Green", "#f4f1ea": "White", "#1b1b1e": "Black", "#c77dff": "Violet" };
const WIDTH_NAMES: Record<number, string> = { 3: "Thin", 6: "Medium", 12: "Thick" };

export interface DrawStyle {
  colour: string;
  width: number;
}
export const DEFAULT_DRAW_STYLE: DrawStyle = { colour: DRAW_COLOURS[0], width: DRAW_WIDTHS[1] };

export function DrawTools({
  note,
  style,
  onStyle,
  text,
  onText,
  onUndo,
  onClear,
  clearLabel,
  secret,
}: {
  /** The Note tool: words instead of a line, and sizes instead of widths. */
  note: boolean;
  style: DrawStyle;
  onStyle: (s: DrawStyle) => void;
  text: string;
  onText: (t: string) => void;
  /** Takes back the viewer's own last drawing, when there is one. */
  onUndo?: () => void;
  onClear?: () => void;
  clearLabel: string;
  /** The DM's side: drawings only the DM's side sees. */
  secret?: { on: boolean; set: (on: boolean) => void; label: string };
}) {
  return (
    <div className="draw-tools">
      {note && (
        <label className="field" style={{ flex: "1 1 180px" }}>
          <span>Note</span>
          <input className="input" value={text} maxLength={DRAW_TEXT_MAX} onChange={(e) => onText(e.target.value)} placeholder="Watch the rafters" />
        </label>
      )}
      <div role="group" aria-label="Colour" className="draw-swatches">
        {DRAW_COLOURS.map((c) => (
          <button key={c} type="button" className="draw-swatch" aria-pressed={style.colour === c} aria-label={COLOUR_NAMES[c] ?? c} title={COLOUR_NAMES[c]} onClick={() => onStyle({ ...style, colour: c })}>
            <span style={{ background: c }} />
          </button>
        ))}
      </div>
      <div role="group" aria-label={note ? "Size" : "Width"} className="row" style={{ gap: 4 }}>
        {DRAW_WIDTHS.map((w) => (
          <button key={w} type="button" className="chip" aria-pressed={style.width === w} onClick={() => onStyle({ ...style, width: w })}>
            {note ? ({ 3: "Small", 6: "Medium", 12: "Large" } as Record<number, string>)[w] : WIDTH_NAMES[w]}
          </button>
        ))}
      </div>
      {secret && (
        <button type="button" className="chip" aria-pressed={secret.on} onClick={() => secret.set(!secret.on)}>
          {secret.label}
        </button>
      )}
      {onUndo && (
        <button type="button" className="btn btn-quiet" onClick={onUndo}>
          Take back my last
        </button>
      )}
      {onClear && (
        <button type="button" className="btn btn-quiet" onClick={onClear}>
          {clearLabel}
        </button>
      )}
    </div>
  );
}
