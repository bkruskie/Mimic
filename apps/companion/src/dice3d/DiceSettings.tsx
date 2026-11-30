/**
 * Dice settings for this device: whether rolls tumble on screen as 3D dice, and their colours (a preset, or the
 * person's own die and number colours). Shown beside the theme picker.
 */
import { DICE_PRESETS, setDiceLook, setShowDice, useDiceSettings } from "./settings";

export function DiceSettings() {
  const { show, look, preset } = useDiceSettings();
  return (
    <div className="dice-settings stack">
      <label className="check">
        <input type="checkbox" checked={show} onChange={(e) => setShowDice(e.target.checked)} />
        <span>Show 3D dice</span>
      </label>
      <p className="muted small">
        Rolls tumble on screen for a moment before the result shows. Tap to skip. Devices set to reduce motion show the result straight away.
      </p>
      <div className="dice-presets" role="group" aria-label="Dice colours">
        {DICE_PRESETS.map((p) => (
          <button key={p.id} type="button" className="chip" aria-pressed={preset === p.id} onClick={() => setDiceLook({ die: p.die, ink: p.ink })}>
            <span className="dice-swatch" style={{ background: p.die, color: p.ink }} aria-hidden="true">
              <i style={{ background: p.ink }} />
            </span>
            {p.label}
          </button>
        ))}
      </div>
      <div className="row dice-custom">
        <label className="field dice-colour">
          <span>Die colour</span>
          <input type="color" value={look.die} onChange={(e) => setDiceLook({ ...look, die: e.target.value })} />
        </label>
        <label className="field dice-colour">
          <span>Number colour</span>
          <input type="color" value={look.ink} onChange={(e) => setDiceLook({ ...look, ink: e.target.value })} />
        </label>
        {preset === null && <span className="muted small">Your own colours</span>}
      </div>
    </div>
  );
}
