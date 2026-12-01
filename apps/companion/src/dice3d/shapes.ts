/**
 * The face table, kept apart from faces.ts so it loads with three.js (scene.ts) and not with the app.
 */
import { DIE_SHAPES, type DieFace, type DieId } from "./faces.gen";

export function faceFor(die: DieId, value: number): DieFace {
  const face = DIE_SHAPES[die].faces.find((f) => f.value === value);
  if (!face) throw new Error(`A d${die} has no face showing ${value}.`);
  return face;
}
