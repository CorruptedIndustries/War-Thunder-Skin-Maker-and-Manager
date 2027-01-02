import { Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Sphere, Vector3, type Object3D } from "three";
import { bytes, call } from "../api.ts";
import { itemKey, ROOF, ROOM, Shelf, tint, type Item, type Thing } from "./things.ts";

/** Which pass an object belongs to: the scene behind, the aircraft, or both. */
export const LAYER = { scene: 0, aircraft: 1, near: 2 };

export type Place = { position: Vec; rotation: number;
  /** From the map (metres, z negated) into the aircraft's axes with its stand at the origin. */
  matrix: number[] };
type Vec = [number, number, number];
/** What `config/hangar.blk` and the settings of its level say; names of numbers are the game's own. */
export type Stand = {
  hangar: string; level: string; time: number | null; aircraft: Place | null; heavy: Place | null; tank: Place | null;
  camera: { fov: number; fovRange: [number, number]; cameraTargetPos: Vec; cameraRelativePos: Vec; defaultDir: [number, number]; vertRange: [number, number]; minCamAlt: number; [k: string]: unknown };
  dof: Record<string, number | number[]>; tone: Record<string, number>; shader: Record<string, number | number[]>; weather: Record<string, number | string>;
};
/** Places and directions in the map's axes. `color` is sRGB, `night` lamps are off by day, `cone` is the whole angle in degrees. */
export type Lamp = { position: Vec; direction: Vec; spot: boolean; cone: number; inner: number | null; color: Vec; alpha: number; brightness: number; radius: number; night: boolean; shadows: boolean };
type Bunch = { name: string; detail: number; near: boolean; flat?: boolean; hide?: string[]; size?: number; distance?: number; count: number; at: number; tints?: number[] | null };

export const stand = (hangar = "hangar") => call<Stand>("stand", { hangar });

/** `[u32 header length][JSON][f32 numbers]` */
function open(b: ArrayBuffer) {
  const n = new DataView(b).getUint32(0, true);
  return { head: JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))) as { groups: Bunch[]; lamps?: Lamp[]; missing: string[] }, floats: new Float32Array(b.slice(4 + n)) };
}

/** How wide textures are worth being at a distance, on a screen 3440 wide. */
const wide = (away: number) => (away < 24 ? 2048 : away < 60 ? 1024 : away < 170 ? 512 : 256);

/** Three columns and a place, as the engine wants them. */
function matrices(from: Float32Array, at: number, which: number[]) {
  const out = new Float32Array(which.length * 16);
  which.forEach((w, k) => { for (let c = 0; c < 4; c++) { for (let r = 0; r < 3; r++) out[k * 16 + c * 4 + r] = from[at + w * 12 + c * 3 + r]; out[k * 16 + c * 4 + 3] = c === 3 ? 1 : 0; } });
  return out;
}

/** Neighbours together, so that what is out of sight is not drawn: only worth it where there is much of something. */
function parts(g: Bunch, floats: Float32Array, triangles: number, middle: Vector3): number[][] {
  const all = Array.from({ length: g.count }, (_, i) => i);
  if (g.count < 2 || g.count * triangles < 24000) return [all];
  const by = new Map<number, number[]>();
  for (const i of all) {
    const x = floats[g.at + i * 12 + 9] - middle.x, z = floats[g.at + i * 12 + 11] - middle.z, far = Math.hypot(x, z), key = far < 55 ? 0 : 1 + Math.floor(((Math.atan2(z, x) + Math.PI) / (Math.PI * 2)) * 7.999);
    const l = by.get(key); if (l) l.push(i); else by.set(key, [i]);
  }
  return [...by.values()];
}

/** The game has a place for each size of aircraft, and one for tanks. */
export type Spot = "aircraft" | "heavy" | "tank";
const SPOT: Record<Spot, string> = { aircraft: "aircraft", heavy: "heavy_aircraft", tank: "tank" };
export type LevelOptions = { hangar?: string; spot?: Spot;
  /** How far from the stand things are drawn, how far the camera may go from the aircraft, and how long the better levels of detail are kept (1 is the game's own). */
  radius?: number; reach?: number; fine?: number;
  /** Called with what is about to be shown, so that its shaders can be made beforehand (`renderer.compileAsync`) and no frame has to wait for them. */
  prepare?: (some: Object3D) => Promise<unknown> };

/** The game's map around the place where an aircraft stands: everything that was put on it, instanced. */
export class Level {
  /** Holds the map's own coordinates; its matrix puts the aircraft's stand in the origin. The ground belongs in here too. */
  readonly group = new Group();
  readonly lamps: Lamp[] = [];
  /** Filled by `load`. */
  stand: Stand | null = null;
  place: Place | null = null;
  readonly stats = { things: 0, draws: 0, triangles: 0, ms: 0, missing: [] as string[] };
  private shelf = new Shelf();
  private carts = new Group();
  private armed = "";
  private gone = false;

  constructor(readonly options: LevelOptions = {}) { this.group.matrixAutoUpdate = false; this.carts.matrixAutoUpdate = false; this.group.name = "level"; this.carts.name = "carts"; }

  /** Nearest things first; `more` is called whenever some have been added. Nothing here throws: what cannot be read is not drawn. */
  async load(more: () => void = () => {}): Promise<void> {
    const t = performance.now(), { hangar = "hangar", spot = "aircraft", radius = 900, reach = 16, fine = 1 } = this.options;
    try {
      const s = await stand(hangar);
      this.stand = s; this.place = s[spot] ?? s.aircraft;
      if (this.gone || !this.place) return;
      this.group.matrix.fromArray(this.place.matrix); this.group.matrixWorldNeedsUpdate = true;
      this.carts.matrix.copy(this.group.matrix).invert();
      this.group.add(this.carts);
      more();
      const { head, floats } = open(await bytes("level", { hangar, place: SPOT[s[spot] ? spot : "aircraft"], radius, reach, fine }));
      if (this.gone) return;
      this.lamps.push(...(head.lamps ?? []));
      this.stats.missing.push(...head.missing);
      this.indoors(head.groups, floats);
      head.groups.sort((a, b) => a.distance! - b.distance!);
      const middle = new Vector3(...this.place.position);
      // In a few portions: what is near is there early, and the reading of the next goes on while the first is being unpacked.
      const portions: Bunch[][] = [[], [], [], []];
      for (const g of head.groups) portions[g.distance! < 40 ? 0 : g.distance! < 120 ? 1 : g.distance! < 320 ? 2 : 3].push(g);
      await Promise.all(portions.map(async (p) => { await this.put(this.group, p, floats, middle); more(); }));
    } catch (e) { console.info("The scene is drawn without the game's hangar.", e); }
    this.stats.ms = Math.round(performance.now() - t);
  }

  /** The weapons this aircraft can carry, on their carts either side of its nose. `front` is how far the nose is ahead of the aircraft's middle, `floor` the height of the ground in its axes. */
  async arm(vehicle: string, front: number): Promise<void> {
    const wanted = `${vehicle}|${front.toFixed(2)}`;
    if (this.armed === wanted) return;
    this.armed = wanted;
    this.carts.traverse((o) => { if (o instanceof InstancedMesh) o.dispose(); });
    this.carts.clear();
    try {
      const { head, floats } = open(await bytes("carts", { vehicle, front }));
      if (this.gone || this.armed !== wanted) return;
      this.stats.missing.push(...head.missing);
      await this.put(this.carts, head.groups, floats, new Vector3(), () => this.armed === wanted);
    } catch (e) { console.info("The aircraft stands without its weapons.", e); }
  }

  /** Height of the concrete the carts stand on, in the aircraft's axes. */
  set floor(y: number) { this.carts.matrix.copy(this.group.matrix).invert().multiply(new Matrix4().makeTranslation(0, y, 0)); this.carts.matrixWorldNeedsUpdate = true; }

  private async put(to: Group, groups: Bunch[], floats: Float32Array, middle: Vector3, still = () => true) {
    const items = groups.map((g): Item => ({ name: g.name, detail: g.detail, hide: g.hide, size: g.flat ? 4096 : wide(Math.max(0, (g.distance ?? 0) - (g.size ?? 0) / 2)) }));
    const all = await this.shelf.load(items);
    if (this.gone || !still()) return;
    const some = new Group();
    some.matrixAutoUpdate = false;
    for (const g of groups) { const t = all.get(itemKey(g)); if (t) this.stock(some, g, t, floats, middle); }
    await this.options.prepare?.(some).catch(() => {});
    if (this.gone || !still()) some.traverse((o) => { if (o instanceof InstancedMesh) o.dispose(); }); else to.add(some);
  }

  private stock(to: Group, g: Bunch, t: Thing, floats: Float32Array, middle: Vector3) {
    this.stats.things += g.count;
    const ball = new Sphere(t.min.clone().add(t.max).multiplyScalar(0.5), t.min.distanceTo(t.max) / 2);
    for (const which of parts(g, floats, t.triangles, middle)) {
      const at = new InstancedBufferAttribute(matrices(floats, g.at, which), 16), tints = g.tints ? new InstancedBufferAttribute(new Float32Array(which.flatMap((w) => tint(g.tints![w]).toArray())), 3) : null;
      const around = new Sphere(), one = new Matrix4(), some = new Sphere();
      which.forEach((_, k) => { some.copy(ball).applyMatrix4(one.fromArray(at.array, k * 16)); if (k) around.union(some); else around.copy(some); });
      for (const p of t.pieces) {
        const m = new InstancedMesh(p.geometry, p.material, 0);
        // The same places for every material of the thing, held once.
        m.instanceMatrix = at; m.count = which.length;
        if (tints && p.tint) m.instanceColor = tints;
        m.boundingSphere = around.clone();
        m.matrixAutoUpdate = false;
        // Weeds and splinters lie in their own shadow otherwise; the game gives them none.
        m.castShadow = p.solid && !g.flat && t.max.y - t.min.y > 0.4; m.receiveShadow = true;
        if (p.depth) m.customDepthMaterial = p.depth;
        m.renderOrder = p.solid ? 0 : 1;
        m.layers.set(g.near ? LAYER.near : LAYER.scene);
        m.name = g.name;
        to.add(m);
        this.stats.draws++; this.stats.triangles += (p.geometry.index!.count / 3) * which.length;
      }
    }
  }

  /** Tells the materials where the nearest open hangar is, so that it is dark inside. */
  private indoors(groups: Bunch[], floats: Float32Array) {
    const g = groups.find((x) => x.name === "aircraft_zone_building_a");
    ROOF.value.makeTranslation(0, 1e4, 0);
    if (g) ROOF.value.copy(new Matrix4().fromArray(matrices(floats, g.at, [0]))).invert();
    ROOM.value.set(43, 34.7, 12, 24);
  }

  get memory() { return this.shelf.memory; }

  /** Gives back everything on the graphics card. The level cannot be used after this. */
  dispose() {
    this.gone = true;
    this.group.traverse((o) => { if (o instanceof InstancedMesh) o.dispose(); });
    this.group.clear(); this.carts.clear();
    this.group.removeFromParent();
    this.shelf.dispose();
    ROOF.value.makeTranslation(0, 1e4, 0);
  }
}
