import { Group, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Vector3, type BufferGeometry, type CompressedArrayTexture, type InstancedBufferGeometry, type Object3D, type PerspectiveCamera, type Scene, type WebGLRenderer } from "three";
import { Baker, Paints, type Painted, type View } from "./ground/bake.ts";
import { block, heightAt, num, readLand, settle, type Land } from "./ground/data.ts";
import { grass } from "./ground/grass.ts";
import { Mirror } from "./ground/mirror.ts";
import { grainStack, landMaterial, looks, show } from "./ground/material.ts";
import { relief } from "./ground/relief.ts";

export type GroundOptions = {
  /** Name of the game's level, e.g. `hangar_field_premium`. */
  level: string;
  /** Where the aircraft stands, in map coordinates with z negated. The land is sharpest here. */
  x: number; z: number;
  renderer: WebGLRenderer;
  /** 1 for a card with 8 GB; .5 takes a quarter of the memory. */
  detail?: number;
  /** How wet it is: 0 dry, .21 the game's usual hangar (the default), .4 after rain. */
  wet?: number;
  /** Blades of grass, at most; 0 for none. */
  grass?: number;
  /** Asked for each new thing before it is shown, so that its shaders can be made ready beside everything else: `(o) => renderer.compileAsync(o, camera, scene)`. */
  prepare?: (o: Object3D) => Promise<unknown>;
  /** Called whenever there is something new to draw. */
  changed?: () => void;
};

/** Widths in metres of the squares the land is painted in, the sharp one first. */
const NEAR = 40, FAR = [112, 448, 1792, 8192];

/**
 * The land the aircraft stands on, from the game's own level: slabs with their joints, tarmac, lines, puddles, and the hills to
 * the horizon. `group` holds it in map coordinates (metres, z negated); hang it under the level's group.
 */
export class Ground {
  readonly group = new Group();
  readonly looks = looks();
  /** For measurements: milliseconds and megabytes. */
  readonly took = { data: 0, textures: 0, painting: 0, all: 0, read: 0, kept: 0, blades: 0 };
  land: Land | null = null;
  private painted: Painted | null = null;
  private baker: Baker | null = null;
  private made: { dispose(): void }[] = [];
  private gone = false;
  private water = new Mirror(this.looks);

  constructor() { this.group.name = "ground"; }

  /** Resolves when all of it is painted. The land shows as soon as its coarsest picture is there, and gets sharper. */
  async load(o: GroundOptions): Promise<void> {
    const t0 = performance.now(), changed = o.changed ?? (() => {}), prepare = o.prepare ?? (async () => {});
    this.baker = new Baker(o.renderer);
    const land = await readLand(o.level, o.x, o.z).catch((e) => { this.baker?.dispose(); this.baker = null; throw e; });
    if (this.gone) return;
    settle(land.heights[0], o.x, o.z);
    this.land = land;
    this.looks.uWater.value = o.wet ?? 0.21 * num(land.settings, "puddlesPowerScale", 1);
    this.took.data = performance.now() - t0;
    const material = this.keep(landMaterial(this.looks, FAR.length)), shape = new Group();
    shape.name = "land";
    for (const g of relief(land.heights, [o.x, o.z])) {
      const mesh = new Mesh<BufferGeometry, MeshStandardMaterial>(this.keep(g), material);
      mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
      shape.add(mesh);
    }
    const compiled = prepare(shape).catch(() => {});

    // The sea around the island.
    const sea = new Mesh(this.keep(new PlaneGeometry(60000, 60000).rotateX(-Math.PI / 2)), this.keep(new MeshStandardMaterial({ color: "#0b1719", roughness: 0.22, metalness: 0 })));
    sea.position.set(o.x, num(land.settings, "water_level", 0), o.z); sea.name = "sea";
    shape.add(sea);

    const micro = block(land.settings, "micro_details"), names = ([] as unknown[]).concat(micro?.values.micro_detail ?? []).filter((n): n is string => typeof n === "string");
    const paints = new Paints(), grain = await paints.stack(names, 512, false).catch(() => null);
    if (this.gone) { paints.dispose(); return; }
    this.keep(paints);
    if (grain) { this.looks.uGrain.value = grainStack(grain as CompressedArrayTexture); this.looks.uGrains.value.set(names.length > 1 ? 255 / Math.floor(255 / (names.length - 1)) : 0, num(micro, "land_micro_details_uv_scale", 2)); }

    const detail = Math.min(1, Math.max(0.25, o.detail ?? 1)), sharp = (n: number) => Math.max(1024, 2 ** Math.round(Math.log2(n * detail)));
    const near: View = { size: NEAR, mid: [o.x, o.z], pixels: detail < 1 ? sharp(4096) : 5120 }, far: View[] = FAR.map((size) => ({ size, mid: size >= 8192 ? [0, 0] : [o.x, o.z], pixels: sharp(2048) }));
    this.painted = await this.baker.paint(land, near, far, (p, ready) => {
      if (this.gone) return;
      show(this.looks, p, ready);
      void compiled.then(() => { if (this.gone) return; if (!shape.parent) this.group.add(shape); changed(); });
    }).catch((e) => (console.warn("ground", e), null));
    Object.assign(this.took, { textures: this.baker.took.textures, painting: this.baker.took.painting, read: this.baker.took.megabytes, kept: (this.painted?.bytes ?? 0) / 1048576, all: performance.now() - t0 });
    this.baker.dispose(); this.baker = null;
    if (this.gone) { this.painted?.dispose(); return; }
    // Grass asks the painted land where it may grow, so it comes last.
    if (this.painted && o.grass !== 0) {
      const blades = await grass(land, this.looks, paints, 95, o.grass ?? 60000).catch((e) => (console.warn("grass", e), null));
      if (blades) await prepare(blades).catch(() => {});
      if (blades && !this.gone) { this.keep(blades.geometry); this.keep(blades.material as MeshStandardMaterial); this.group.add(blades); this.took.blades = (blades.geometry as InstancedBufferGeometry).instanceCount; changed(); }
    }
  }

  private keep<T extends { dispose(): void }>(t: T): T { this.made.push(t); return t; }

  /** Height of the land in metres at a place in map coordinates (z negated). 0 until the land is there. */
  heightAt(x: number, z: number): number { return this.land ? heightAt(this.land.heights, x, z) : 0; }

  /** Lets the puddles mirror what is in `layers` (the aircraft). Call it before the picture is drawn, whenever the view or the aircraft changed; without it they mirror the sky only. */
  mirror(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, layers: number[]) {
    if (!this.land) return;
    this.group.updateWorldMatrix(true, false);
    const [x, z] = this.land.around, at = new Vector3(x, this.heightAt(x, z), z).applyMatrix4(this.group.matrixWorld), up = new Vector3(0, 1, 0).applyMatrix4(new Matrix4().extractRotation(this.group.matrixWorld));
    this.water.draw(renderer, scene, camera, at, up, this.group, layers);
  }

  dispose() {
    this.gone = true;
    this.water.dispose();
    this.baker?.dispose();
    this.painted?.dispose();
    for (const m of this.made) m.dispose();
    this.group.clear();
  }
}
