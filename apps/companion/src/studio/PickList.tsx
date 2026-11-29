/**
 * Ticking things to copy: maps, world entries, handouts, encounters, adventures, pictures for the table, sounds and
 * the DM's own creatures, one check box list per kind. Ticking an adventure or encounter also ticks what it uses,
 * and a world entry the entries inside it; the DM can untick any of them. Used by Copy to another campaign, Save
 * to your library, Add from your library and the Library screen.
 */
import { countPick, describeCount, entriesInside, withNeeds, type LibraryCampaign, type LibraryPick } from "@mimicbox/table";
import { StoredImage } from "./pictures";

type Kind = keyof LibraryPick;

/** One kind of thing, as check boxes; a picture shows beside its caption. */
function Choose({ legend, options, chosen, onToggle }: { legend: string; options: { id: string; label: string; imageId?: string }[]; chosen: string[]; onToggle: (id: string, on: boolean) => void }) {
  if (!options.length) return null;
  return (
    <fieldset className="field scene-picks">
      <legend>{legend}</legend>
      <div className="scene-pick-list">
        {options.map((o) => (
          <label key={o.id} className="check">
            <input type="checkbox" checked={chosen.includes(o.id)} onChange={(e) => onToggle(o.id, e.currentTarget.checked)} />
            {o.imageId && (
              <span className="pick-thumb">
                <StoredImage id={o.imageId} alt="" />
              </span>
            )}
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const LOOSE = "loose";
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Whether there is anything to tick. */
export const hasAnything = (c: LibraryCampaign) => [c.maps, c.world, c.handouts, c.encounters, c.scenes, c.art, c.sounds, c.creatures].some((l) => (l ?? []).length > 0);

/** "1 map and 2 handouts", with a capital, or "Nothing ticked yet". */
export function pickSummary(c: LibraryCampaign, pick: LibraryPick): { total: number; text: string } {
  const count = countPick(c, pick);
  const total = Object.values(count).reduce((a, b) => a + b, 0);
  const words = describeCount(count);
  return { total, text: total ? `${words[0]!.toUpperCase()}${words.slice(1)}` : "Nothing ticked yet" };
}

export function PickList({ source, pick, onPick }: { source: LibraryCampaign; pick: LibraryPick; onPick: (p: LibraryPick) => void }) {
  const scenes = source.scenes ?? [];
  const loose = scenes.filter((s) => !s.adventureId);
  const toggle = (kind: Kind, id: string, on: boolean) => {
    if (kind === "adventures" && id === LOOSE) {
      const ids = loose.map((s) => s.id);
      const next = { ...pick, scenes: on ? [...new Set([...pick.scenes, ...ids])] : pick.scenes.filter((x) => !ids.includes(x)) };
      return onPick(on ? withNeeds(source, next) : next);
    }
    // An entry comes with the entries inside it, ticked or unticked together; each can still be unticked alone.
    const ids = kind === "entries" ? [id, ...entriesInside(source.world ?? [], id)] : [id];
    const next = { ...pick, [kind]: on ? [...new Set([...pick[kind], ...ids])] : pick[kind].filter((x) => !ids.includes(x)) };
    // Ticking an encounter or an adventure ticks what it uses too; the DM can untick any of it.
    onPick(on && (kind === "encounters" || kind === "adventures") ? withNeeds(source, next) : next);
  };
  return (
    <>
      <Choose
        legend="Adventures"
        options={[...(source.adventures ?? []).map((a) => ({ id: a.id, label: `${a.title} (${plural(scenes.filter((s) => s.adventureId === a.id).length, "scene")})` })), ...(loose.length ? [{ id: LOOSE, label: `Scenes in no adventure (${loose.length})` }] : [])]}
        chosen={[...pick.adventures, ...(loose.length && loose.every((s) => pick.scenes.includes(s.id)) ? [LOOSE] : [])]}
        onToggle={(id, on) => toggle("adventures", id, on)}
      />
      <Choose legend="Encounters" options={(source.encounters ?? []).map((e) => ({ id: e.id, label: e.name }))} chosen={pick.encounters} onToggle={(id, on) => toggle("encounters", id, on)} />
      <Choose legend="Maps" options={(source.maps ?? []).map((m) => ({ id: m.id, label: m.name }))} chosen={pick.maps} onToggle={(id, on) => toggle("maps", id, on)} />
      <Choose legend="World entries" options={(source.world ?? []).map((e) => ({ id: e.id, label: e.title }))} chosen={pick.entries} onToggle={(id, on) => toggle("entries", id, on)} />
      <Choose legend="Handouts" options={(source.handouts ?? []).map((h) => ({ id: h.id, label: h.title }))} chosen={pick.handouts} onToggle={(id, on) => toggle("handouts", id, on)} />
      <Choose legend="Pictures for the table" options={(source.art ?? []).map((a) => ({ id: a.id, label: a.caption || "No caption", imageId: a.imageId }))} chosen={pick.art} onToggle={(id, on) => toggle("art", id, on)} />
      <Choose legend="Sounds" options={(source.sounds ?? []).map((s) => ({ id: s.id, label: s.name }))} chosen={pick.sounds} onToggle={(id, on) => toggle("sounds", id, on)} />
      <Choose legend="Your creatures" options={(source.creatures ?? []).map((c) => ({ id: c.id, label: `${c.name} (CR ${c.cr})` }))} chosen={pick.creatures} onToggle={(id, on) => toggle("creatures", id, on)} />
    </>
  );
}
