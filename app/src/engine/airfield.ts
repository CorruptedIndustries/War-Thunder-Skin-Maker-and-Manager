import {
  CanvasTexture, CircleGeometry, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Vector3, type Material, type Object3D, type PerspectiveCamera, type Scene, type WebGLRenderer,
} from "three";
import { Ground } from "./ground.ts";
import type { Lighting } from "./light.ts";
import { LAYER, Level, type Spot } from "./level.ts";

/**
 * The scene of the in-game look: the game's own hangar map around the aircraft, read from the player's install (what stands there: `level.ts`,
 * the land: `ground.ts`), and what
 * only this app needs: jacks under an aircraft without wheels, and the dark where tyres meet the ground. Without the map's files a plain
 * ground is left.
 */
export { LAYER };

const canvas = (w: number, h: number) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return [c, c.getContext("2d")!] as const; };

/** The concrete lies this far below the height the game's settings give for the stand. */
const SUNK = 0.16;
/** Aircraft with more span than this stand on the game's place for heavy ones. */
const HEAVY = 27;

/** The map stays while aircraft come and go; only a change of place or season loads it again. */
let kept: { level: Level; ground: Ground; key: string; done: Promise<void>; shown: boolean } | null = null;
let watcher: (() => void) | null = null;
let hangar = "hangar";
export type Maker = { renderer: WebGLRenderer; prepare(o: Object3D): Promise<unknown>;
  /** Draws everything in a hidden group once, out of sight and a little at a time, so that showing it stops nothing. */
  rehearse(hidden: Object3D): Promise<void> };
function map(spot: Spot, { renderer, prepare }: Maker) {
  const key = `${hangar}|${spot}`;
  if (kept?.key === key) return kept;
  leaveMap();
  const level = new Level({ hangar, spot, prepare }), ground = new Ground();
  let laid: Promise<void> | null = null;
  // Where the land is wanted is known as soon as the level has found its place; both then load side by side.
  const more = () => {
    if (!laid && level.stand && level.place) {
      const [x, , z] = level.place.position;
      level.group.add(ground.group);
      laid = ground.load({ level: level.stand.level.replace(/^.*\/|\.bin$/g, ""), x, z, renderer, prepare, changed: () => watcher?.() }).catch((e) => console.info("The scene is drawn without the game's ground.", e));
    }
    watcher?.();
  };
  return (kept = { level, ground, key, done: level.load(more).then(() => laid ?? undefined), shown: false });
}
/** Gives the map's memory back, for when the other look is shown for longer. It is read again when needed. */
export function leaveMap() { kept?.ground.dispose(); kept?.level.dispose(); kept = null; }
/** By the name of its settings in the game: `hangar`, `hangar_winter`, `hangar_halloween`, ... Takes effect with the next `Airfield`. */
export function chooseHangar(name: string) { hangar = name; }
/** The game shows its snowy hangar from 10 December to 8 January (`globals/config/hangarscenes.nut`). */
export const snowy = (d = new Date()) => (d.getMonth() === 11 && d.getDate() >= 10) || (d.getMonth() === 0 && d.getDate() < 8);

export class Airfield {
  /** Leans with the ground. Everything in it is placed from the middle of the ground. */
  readonly group = new Group();
  /** The game's map; its `group` is in the map's own coordinates. */
  readonly level: Level;
  readonly land: Ground;
  /** Whether that has happened. */
  complete = false;
  /** When everything of the map is there. */
  readonly done: Promise<void>;
  private stand = new Group();
  private jacks = new Group();
  private ground: Mesh<CircleGeometry, MeshStandardMaterial>;
  private blot: Mesh<PlaneGeometry, MeshBasicMaterial> | null = null;
  private size: number;
  /** Distances are the map's own, whatever the aircraft. */
  readonly wide = 1;

  constructor(length: number, width: number, readonly y: number, readonly x: number, _which: Lighting, make: Maker, ready: (all: boolean) => void, vehicle?: string, tank = false) {
    this.size = Math.max(length, width) / 17;
    this.stand.position.set(x, y, 0);
    this.ground = new Mesh(new CircleGeometry(1500, 64), new MeshStandardMaterial({ color: "#8f8c86", roughness: 0.95, metalness: 0 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.02;
    this.ground.receiveShadow = true;
    this.stand.add(this.ground);
    const m = map(tank ? "tank" : width > HEAVY ? "heavy" : "aircraft", make), place = new Group();
    this.level = m.level; this.land = m.ground; this.done = m.done; this.complete = m.shown;
    // Nothing comes in piece by piece: the aircraft waits on plain ground until all of the map is there with its shaders and textures.
    const show = () => { this.complete = true; if (tank) this.settleTank(place, y); place.visible = !!this.level.place; this.ground.visible = !this.land.group.children.length; };
    // The aircraft's own origin is what the game puts on its place.
    place.position.set(0, y + SUNK, 0);
    place.visible = false;
    if (m.shown) show();
    watcher = () => { if (this.complete) ready(false); };
    place.add(this.level.group);
    this.group.add(this.stand, this.jacks, place);
    const armed = vehicle && !tank ? this.arm(vehicle, x + length / 2) : this.done;
    if (!m.shown) void armed.then(() => (this.group.parent ? make.rehearse(place) : undefined)).then(() => { m.shown = true; if (!watcher || kept !== m || !this.group.parent) return; show(); ready(true); });
  }

  /** The settings put a tank 87 cm under the concrete and the game lets it stand on what is there, so the map goes down by as much. */
  private settleTank(map: Group, y: number) {
    const at = this.level.place?.position;
    if (at && this.land.group.children.length) map.position.y = y + at[1] - this.land.heightAt(at[0], at[2]);
  }

  /** Sets out the weapons of this aircraft, by the name of its settings or of its model. */
  arm(vehicle: string, front: number) { return this.done.then(() => { this.level.floor = -SUNK; return this.level.arm(vehicle, front); }).then(() => watcher?.()); }

  /** The aircraft in the puddles, for the picture about to be drawn. */
  mirror(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) { if (this.land.group.children.length) this.land.mirror(renderer, scene, camera, [LAYER.aircraft, LAYER.near]); }

  /** Call after the group has been placed. */
  settle() { this.group.updateMatrixWorld(true); }

  /** The dark that gathers under an aircraft even where no sun reaches. */
  shadow(image: HTMLCanvasElement, mid: number, scale: number) {
    const [c, g] = canvas(image.width * 1.6, image.height * 1.6);
    g.filter = "blur(7px)";
    g.drawImage(image, image.width * 0.3, image.height * 0.3);
    const t = new CanvasTexture(c);
    this.blot?.geometry.dispose(); this.blot?.material.map?.dispose(); this.blot?.material.dispose(); this.blot?.removeFromParent();
    this.blot = new Mesh(new PlaneGeometry(c.width / scale, c.height / scale), new MeshBasicMaterial({ map: t, color: "#000000", transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    this.blot.rotation.x = -Math.PI / 2;
    this.blot.position.set(mid - this.x, 0.03, 0);
    this.blot.renderOrder = 2;
    this.stand.add(this.blot);
  }

  /** And the darkest of it, right where a wheel meets the concrete. */
  press(at: [number, number][]) {
    if (!at.length) return;
    const [c, g] = canvas(64, 64), f = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    f.addColorStop(0, "rgb(0 0 0 / .9)"); f.addColorStop(0.35, "rgb(0 0 0 / .5)"); f.addColorStop(1, "rgb(0 0 0 / 0)");
    g.fillStyle = f; g.fillRect(0, 0, 64, 64);
    const k = Math.min(1.7, Math.max(0.75, this.size)), spot = new InstancedMesh(new PlaneGeometry(1.15 * k, 0.8 * k), new MeshBasicMaterial({ map: new CanvasTexture(c), color: "#000000", transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), at.length);
    at.forEach(([x, z], i) => spot.setMatrixAt(i, new Matrix4().makeRotationX(-Math.PI / 2).setPosition(x - this.x, 0.035, z)));
    spot.renderOrder = 3; spot.frustumCulled = false; spot.userData.own = spot.userData.paint = true;
    this.stand.add(spot);
  }

  open() { /* always under an open sky */ }
  /** How bright the scene is drawn: held back while somebody paints. */
  quiet = 1;

  /** Tripod jacks, which is how ground crews hold an aircraft whose wheels are folded away. */
  hold(points: Vector3[]) {
    const paint = new MeshStandardMaterial({ color: "#c98d17", roughness: 0.58, metalness: 0.15 }), steel = new MeshStandardMaterial({ color: "#a9adb0", roughness: 0.3, metalness: 0.85 }), pad = new MeshStandardMaterial({ color: "#26282a", roughness: 0.8 });
    const k = Math.min(1.5, Math.max(0.7, this.size));
    const bar = (a: Vector3, b: Vector3, r: number, m: MeshStandardMaterial, r2 = r) => {
      const d = b.clone().sub(a), mesh = new Mesh(new CylinderGeometry(r2, r, d.length(), 14), m);
      mesh.position.copy(a).addScaledVector(d, 0.5);
      mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), d.normalize());
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.layers.set(LAYER.near);
      this.jacks.add(mesh);
    };
    for (const p of points) {
      const h = p.y - this.y, body = h * 0.66, foot = Math.min(h * 0.5, 0.75 * k), V = (x: number, y: number, z: number) => new Vector3(p.x + x, this.y + y, p.z + z);
      if (h < 0.12) continue;
      bar(V(0, h * 0.1, 0), V(0, body, 0), 0.085 * k, paint, 0.075 * k);
      bar(V(0, body, 0), V(0, h - 0.05 * k, 0), 0.042 * k, steel);
      bar(V(0, h - 0.06 * k, 0), V(0, h + 0.01, 0), 0.05 * k, pad, 0.1 * k);
      const feet = [0, 1, 2].map((i) => { const a = (i * Math.PI * 2) / 3 + 0.5; return V(Math.cos(a) * foot, 0.03 * k, Math.sin(a) * foot); });
      feet.forEach((f, i) => {
        bar(f, V(0, body * 0.93, 0), 0.03 * k, paint);
        bar(f, V(0, h * 0.13, 0), 0.022 * k, paint);
        const low = f.clone(), next = feet[(i + 1) % 3].clone(); low.y = next.y = this.y + 0.05 * k;
        bar(low, next, 0.016 * k, paint);
        bar(f.clone().setY(this.y), f.clone().setY(this.y + 0.04 * k), 0.1 * k, pad, 0.09 * k);
      });
    }
  }
  /** From below, the jacks would only stand in the way of the brush. */
  below(on: boolean) { this.jacks.visible = !on; }

  dispose() {
    watcher = null;
    // The map stays for the next aircraft.
    this.level.group.removeFromParent();
    this.blot?.material.map?.dispose();
    const own = (o: Object3D) => { if (o instanceof InstancedMesh) { if (o.userData.own) o.geometry.dispose(); if (o.userData.paint) (o.material as Material).dispose(); o.dispose(); } else if (o instanceof Mesh) { o.geometry.dispose(); (o.material as MeshStandardMaterial).dispose(); } };
    this.group.traverse(own);
  }
}
