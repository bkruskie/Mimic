/**
 * Draws dice tumbling onto the screen and settling on their real results. Loaded with a dynamic import only when
 * dice are rolled, so three.js never weighs on the app's first load. The dice meshes come from public/dice/, made
 * by tools/dice/convert.mjs from "Polyhedral Dice Set for DnD" by bronkula (CC BY).
 *
 * There is no physics: each die follows a scripted throw that ends, by construction, on the face its result shows.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  ShadowMaterial,
  WebGLRenderer,
} from "three";
import { faceFor } from "./shapes";
import { bounceHeight, easeOut, restingRotation, tumbleRotation, type ShownDie, type Vec3 } from "./faces";
import { DIE_SHAPES, type DieId } from "./faces.gen";
import type { DiceLook } from "./settings";

/** How long the dice tumble, then how long they rest before the result shows, in milliseconds. */
export const TUMBLE_MS = 1100;
export const HOLD_MS = 450;

const SPACING = 2.5;
const FOV = 35;
const geometries = new Map<DieId, Promise<BufferGeometry>>();

/** Reads a die mesh in the format tools/dice/lib.mjs packs: int16 positions, then the body's and the numbers' indices. */
export function readMesh(bytes: ArrayBuffer): { positions: Float32Array; indices: Uint16Array; bodyCount: number } {
  const view = new DataView(bytes);
  if (view.getUint32(0, false) !== 0x4d424431) throw new Error("That file isn't a Mimic Box die mesh.");
  const vertexCount = view.getUint32(4, true);
  const bodyCount = view.getUint32(8, true);
  const inkCount = view.getUint32(12, true);
  const extent = view.getFloat32(16, true);
  const posBytes = vertexCount * 6;
  const padded = posBytes + ((4 - (posBytes % 4)) % 4);
  const positions = new Float32Array(vertexCount * 3);
  for (let i = 0; i < positions.length; i++) positions[i] = (view.getInt16(20 + i * 2, true) / 32767) * extent;
  const indices = new Uint16Array(bytes.slice(20 + padded, 20 + padded + (bodyCount + inkCount) * 2));
  return { positions, indices, bodyCount };
}

function loadGeometry(die: DieId): Promise<BufferGeometry> {
  let g = geometries.get(die);
  if (!g) {
    g = fetch(new URL(`dice/d${die}.bin`, document.baseURI))
      .then((r) => {
        if (!r.ok) throw new Error(`The d${die} model didn't load (${r.status}).`);
        return r.arrayBuffer();
      })
      .then((bytes) => {
        const { positions, indices, bodyCount } = readMesh(bytes);
        const indexed = new BufferGeometry();
        indexed.setAttribute("position", new BufferAttribute(positions, 3));
        indexed.setIndex(new BufferAttribute(indices, 1));
        indexed.addGroup(0, bodyCount, 0);
        indexed.addGroup(bodyCount, indices.length - bodyCount, 1);
        // Flat faces: unshare the vertices so every triangle gets its own normal.
        const flat = indexed.toNonIndexed();
        flat.computeVertexNormals();
        indexed.dispose();
        return flat;
      });
    g.catch(() => geometries.delete(die));
    geometries.set(die, g);
  }
  return g;
}

/** Where each die comes to rest: a centred grid on the table, as wide as the screen suits. */
export function restingSpots(count: number, aspect: number): [number, number][] {
  const cols = Math.max(1, Math.min(count, Math.ceil(Math.sqrt(count * aspect))));
  const rows = Math.ceil(count / cols);
  const spots: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / cols);
    const inRow = row === rows - 1 ? count - row * cols : cols;
    const col = i % cols;
    spots.push([(col - (inRow - 1) / 2) * SPACING, (row - (rows - 1) / 2) * SPACING]);
  }
  return spots;
}

/**
 * Starts the tumble in `host` and resolves once the dice are on screen, with a function that stops it and frees
 * the graphics memory. Rejects if WebGL or a model fails, so the caller can show the result straight away.
 */
export async function rollScene(host: HTMLElement, dice: ShownDie[], look: DiceLook): Promise<() => void> {
  const loaded = await Promise.all(dice.map((d) => loadGeometry(d.die)));
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.domElement.className = "dice-canvas";
  host.appendChild(renderer.domElement);

  const scene = new Scene();
  scene.add(new HemisphereLight(0xffffff, 0x50404a, 1.6));
  const sun = new DirectionalLight(0xffffff, 2.4);
  sun.position.set(4, 12, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const shadowCam = sun.shadow.camera;
  [shadowCam.left, shadowCam.right, shadowCam.top, shadowCam.bottom] = [-14, 14, 14, -14];
  scene.add(sun);
  const floor = new Mesh(new PlaneGeometry(80, 80), new ShadowMaterial({ opacity: 0.3 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const body = new MeshStandardMaterial({ color: new Color(look.die), roughness: 0.35, metalness: 0.05 });
  const ink = new MeshStandardMaterial({ color: new Color(look.ink), roughness: 0.45, metalness: 0.25 });
  const faded = [body.clone(), ink.clone()];
  for (const m of faded) Object.assign(m, { transparent: true, opacity: 0.4 });
  const materials = [body, ink, ...faded];

  const camera = new PerspectiveCamera(FOV, 1, 0.1, 200);
  const size = () => {
    const w = host.clientWidth || window.innerWidth;
    const h = host.clientHeight || window.innerHeight;
    return { w, h, aspect: w / Math.max(1, h) };
  };
  const { aspect } = size();
  const spots = restingSpots(dice.length, aspect);
  const extentX = Math.max(...spots.map(([x]) => Math.abs(x))) + 1.4;
  const extentZ = Math.max(...spots.map(([, z]) => Math.abs(z))) + 1.4;

  const frame = () => {
    const { w, h, aspect } = size();
    renderer.setSize(w, h, false);
    camera.aspect = aspect;
    // Far enough that the settled dice fill no more than about 60% of the screen, and one die isn't huge.
    const tan = Math.tan(((FOV / 2) * Math.PI) / 180);
    const fit = Math.max(extentZ / tan, extentX / (tan * aspect)) / 0.6;
    const least = 4.2 / (tan * Math.min(1, aspect));
    const distance = Math.max(fit, least);
    camera.position.set(0, distance * 0.94, distance * 0.34);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
  };
  frame();

  const throws = dice.map((d, i) => {
    const shape = DIE_SHAPES[d.die];
    const mesh = new Mesh(loaded[i]!, d.kept ? [body, ink] : faded);
    mesh.castShadow = true;
    scene.add(mesh);
    const [x, z] = spots[i]!;
    const angle = Math.random() * Math.PI * 2;
    const axis: Vec3 = [Math.cos(angle), 0.4 * (Math.random() - 0.5), Math.sin(angle)];
    return {
      mesh,
      rest: restingRotation(faceFor(d.die, d.value), (Math.random() - 0.5) * 0.7),
      axis,
      spin: Math.PI * (4 + Math.random() * 3),
      // Thrown in from the bottom edge of the screen, a little to either side.
      from: [x * 0.4 + (Math.random() - 0.5) * 3, extentZ + 5 + Math.random() * 2] as [number, number],
      to: [x, z] as [number, number],
      height: shape.rest,
      drop: 3 + Math.random(),
      delay: Math.random() * 0.08,
    };
  });

  const q = new Quaternion();
  const start = performance.now();
  let raf = 0;
  const draw = (now: number) => {
    const elapsed = (now - start) / TUMBLE_MS;
    for (const th of throws) {
      const t = Math.min(1, Math.max(0, (elapsed - th.delay) / (1 - th.delay)));
      const e = easeOut(t);
      th.mesh.position.set(th.from[0] + (th.to[0] - th.from[0]) * e, th.height + bounceHeight(th.drop, t), th.from[1] + (th.to[1] - th.from[1]) * e);
      th.mesh.quaternion.copy(q.fromArray(tumbleRotation(th.rest, th.axis, th.spin, t)));
    }
    renderer.render(scene, camera);
    if (elapsed < 1) raf = requestAnimationFrame(draw);
  };
  draw(start);
  raf = requestAnimationFrame(draw);
  const resize = () => {
    frame();
    renderer.render(scene, camera);
  };
  window.addEventListener("resize", resize);

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener("resize", resize);
    for (const m of materials) m.dispose();
    floor.geometry.dispose();
    (floor.material as ShadowMaterial).dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  };
}
