/**
 * Which dice to draw for a roll, and how to turn each so the face with its real result ends on top. The result
 * always comes from @mimicbox/dice; the animation only shows it. Plain maths, no three.js, so it stays in the main
 * bundle and is unit tested (faces.test.ts).
 */
import type { RollResult } from "@mimicbox/dice";
import type { DieFace, DieId } from "./faces.gen";

export type Vec3 = [number, number, number];
/** A rotation as x, y, z, w, as three.js keeps it. */
export type Quat = [number, number, number, number];

export interface ShownDie {
  die: DieId;
  /** The value of the face that ends on top: 1 to 20, a d10's 10 for its "0", 0 to 90 on the percentile die. */
  value: number;
  /** False for a die that a keep or drop left out of the total. */
  kept: boolean;
}

/** At most this many dice tumble; a bigger roll shows its first ones (the total still counts every die). */
export const MAX_SHOWN = 20;

const MODELLED: Record<number, DieId> = { 4: "4", 6: "6", 8: "8", 10: "10", 12: "12", 20: "20" };

/** The dice that show a roll's result. A d100 is the percentile die and a d10. Dice of other sizes aren't shown. */
export function diceToShow(result: RollResult): ShownDie[] {
  const out: ShownDie[] = [];
  for (const term of result.terms) {
    if (term.kind !== "dice") continue;
    for (const d of term.dice) {
      if (term.sides === 100) {
        const { tens, units } = percentileFaces(d.value);
        out.push({ die: "00", value: tens, kept: d.kept }, { die: "10", value: units, kept: d.kept });
      } else if (MODELLED[term.sides]) {
        out.push({ die: MODELLED[term.sides]!, value: d.value, kept: d.kept });
      }
    }
  }
  return out.slice(0, MAX_SHOWN);
}

/** 1 to 100 as the percentile die's tens (00 to 90) and the d10's face (1 to 10, where 10 is its "0"). 100 is 00 and 0. */
export function percentileFaces(value: number): { tens: number; units: number } {
  if (!Number.isInteger(value) || value < 1 || value > 100) throw new Error(`A d100 can't show ${value}.`);
  if (value === 100) return { tens: 0, units: 10 };
  const units = value % 10;
  return { tens: value - units, units: units === 0 ? 10 : units };
}

// ---------------------------------------------------------------- rotations

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

export function multiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

export function axisAngle(axis: Vec3, angle: number): Quat {
  const [x, y, z] = norm(axis);
  const s = Math.sin(angle / 2);
  return [x * s, y * s, z * s, Math.cos(angle / 2)];
}

export function rotate(q: Quat, v: Vec3): Vec3 {
  const p = multiply(multiply(q, [v[0], v[1], v[2], 0]), [-q[0], -q[1], -q[2], q[3]]);
  return [p[0], p[1], p[2]];
}

/** The rotation whose columns are the given orthonormal axes. */
function fromBasis(x: Vec3, y: Vec3, z: Vec3): Quat {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
  }
  if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    return [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  }
  if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    return [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
  return [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
}

/**
 * The resting rotation that puts the face on top (+y) with its number reading away from the viewer (-z, the top of
 * the screen for a camera above and in front), then turned by `twist` radians about the vertical so dice don't all
 * line up.
 */
export function restingRotation(face: DieFace, twist = 0): Quat {
  const n = norm(face.normal);
  const up = norm(face.up);
  const right = cross(up, n);
  // Mesh frame -> world: right to +x, normal to +y, up to -z. As a matrix, world = M * mesh, M = T * S^T where S has
  // columns right, normal, up and T has columns +x, +y, -z. Its columns are M applied to the mesh's x, y, z axes.
  const col = (i: 0 | 1 | 2): Vec3 => [right[i], n[i], -up[i]];
  const q = fromBasis(col(0), col(1), col(2));
  return multiply(axisAngle([0, 1, 0], twist), q);
}

/**
 * The die's rotation at time t (0 to 1) of its tumble: spun about `axis` by `spin` radians at the start, unwinding to
 * exactly `rest` at t = 1.
 */
export function tumbleRotation(rest: Quat, axis: Vec3, spin: number, t: number): Quat {
  const left = 1 - easeOut(Math.min(1, Math.max(0, t)));
  return multiply(axisAngle(axis, spin * left), rest);
}

export const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** Height above resting at time t: dropped from `drop`, bouncing twice, still at t = 1. */
export function bounceHeight(drop: number, t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return drop * (1 - c) ** 2 * Math.abs(Math.cos(2.5 * Math.PI * c));
}

/** True when `up` (a die's face normal turned by q) points straight up. */
export function facesUp(q: Quat, normal: Vec3, tolerance = 1e-6): boolean {
  return dot(rotate(q, norm(normal)), [0, 1, 0]) > 1 - tolerance;
}
