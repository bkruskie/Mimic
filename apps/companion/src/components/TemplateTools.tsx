/**
 * The Templates tool's controls, for players, the DM and co-DMs: the shape and size to place, and the templates on
 * the map with what each covers. Placing happens on the map (MapView), by dragging from the template's origin.
 */
import { LINE_WIDTH_MAX, SIZE_LABEL, TEMPLATE_FEET_MAX, TEMPLATE_SHAPES, describeTemplate, fitFeet, isRadial, validFeet, type TemplateSpec } from "@mimicbox/table";
import { useEffect, useState } from "react";

export interface TemplateRow {
  id: string;
  /** Whose it is. */
  label: string;
  spec: TemplateSpec;
  /** Names of the tokens under it that this viewer can see. */
  covers: string[];
  canRemove: boolean;
  dmOnly?: boolean;
}

const SHAPE_NAMES: Record<TemplateSpec["shape"], string> = { cone: "Cone", cube: "Cube", cylinder: "Cylinder", emanation: "Emanation", line: "Line", sphere: "Sphere" };

export function TemplateTools({
  spec,
  onSpec,
  rows,
  onRemove,
  onClear,
  secret,
  full,
}: {
  spec: TemplateSpec;
  onSpec: (spec: TemplateSpec) => void;
  rows: TemplateRow[];
  onRemove: (id: string) => void;
  /** The DM's side: take every template off the map. */
  onClear?: () => void;
  /** The DM's side: place templates only the DM's side sees. */
  secret?: { on: boolean; set: (on: boolean) => void; label: string };
  /** Why nothing more can be placed, if so. */
  full?: string | null;
}) {
  const hint = isRadial(spec.shape) ? "Drag it into place on the map and let go." : "Press where it starts, drag the way it points, and let go.";
  return (
    <div className="stack template-tools" style={{ gap: 8 }}>
      <div className="row" style={{ alignItems: "end" }}>
        <label className="field" style={{ width: 150 }}>
          <span>Shape</span>
          <select
            className="input"
            value={spec.shape}
            onChange={(e) => {
              const shape = e.target.value as TemplateSpec["shape"];
              onSpec(shape === "line" ? { shape, size: spec.size, width: spec.width ?? 5 } : { shape, size: spec.size });
            }}
          >
            {TEMPLATE_SHAPES.map((s) => (
              <option key={s} value={s}>
                {SHAPE_NAMES[s]}
              </option>
            ))}
          </select>
        </label>
        <FeetField label={SIZE_LABEL[spec.shape]} value={spec.size} max={TEMPLATE_FEET_MAX} onChange={(size) => onSpec({ ...spec, size })} />
        {spec.shape === "line" && <FeetField label="Width (ft)" value={spec.width ?? 5} max={LINE_WIDTH_MAX} onChange={(width) => onSpec({ ...spec, width })} />}
        {secret && (
          <label className="row" style={{ alignItems: "center", gap: 8, minHeight: 44 }}>
            <input type="checkbox" checked={secret.on} onChange={(e) => secret.set(e.target.checked)} />
            <span>{secret.label}</span>
          </label>
        )}
      </div>
      <p className={full ? "notice small" : "muted small"} style={{ margin: 0 }}>
        {full ?? `${hint} Everyone at the table sees it.`}
      </p>
      {rows.length > 0 && (
        <ul className="rows" aria-label="Templates on the map">
          {rows.map((r) => {
            const what = `${r.label}: ${describeTemplate(r.spec)}`;
            return (
              <li key={r.id} className="resource spread">
                <span className={r.dmOnly ? "secret" : undefined}>
                  {what}
                  {r.dmOnly ? " (only the DM's side sees it)" : ""}
                  {r.covers.length > 0 && <span className="muted small"> Covers: {r.covers.join(", ")}</span>}
                </span>
                {r.canRemove && (
                  <button className="btn btn-quiet small" aria-label={`Remove ${what}`} onClick={() => onRemove(r.id)}>
                    Remove
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {onClear && rows.length > 0 && (
        <div>
          <button className="btn" onClick={onClear}>
            Clear templates
          </button>
        </div>
      )}
    </div>
  );
}

/** A size in feet: typed freely, kept to whole steps of 5 within the bounds when the field is left. */
function FeetField({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = fitFeet(Number(text), max);
    setText(String(n));
    if (n !== value) onChange(n);
  };
  return (
    <label className="field" style={{ width: 110 }}>
      <span>{label}</span>
      <input
        className="input"
        inputMode="numeric"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          // A size that's already allowed takes effect at once, so a drag straight after typing uses it.
          const n = Number(e.target.value);
          if (validFeet(n, max) && n !== value) onChange(n);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
      />
    </label>
  );
}
