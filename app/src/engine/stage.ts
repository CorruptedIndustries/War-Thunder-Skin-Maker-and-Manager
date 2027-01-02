import {
  AmbientLight, BufferAttribute, BufferGeometry, Color, CubeCamera, DirectionalLight, DoubleSide, HalfFloatType, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  MOUSE, NoColorSpace, NoToneMapping, Object3D, OrthographicCamera, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Raycaster, Scene, ShaderMaterial, Texture, Triangle, Vector2, Vector3, WebGLCubeRenderTarget, WebGLRenderer,
  Euler, FogExp2, Quaternion, LinearMipmapLinearFilter, LinearFilter, type Material, type WebGLRenderTarget,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { acceleratedRaycast, MeshBVH } from "three-mesh-bvh";
import { bytes } from "../api.ts";
import { Airfield, chooseHangar, LAYER, leaveMap } from "./airfield.ts";
import { Floor, Name } from "./floor.ts";
import { environment, type Lighting } from "./light.ts";
import { BEHIND } from "./lens.ts";
import { readModel, type Model, type PartSet, type Role } from "./model.ts";
import { Painter, touches, type Canvas, type Live } from "./painter.ts";
import { Film, PASSES, type Look } from "./post.ts";
import { Canopy } from "./post-canopy.ts";
import { aim, give, nest, prepare } from "./shadow.ts";
import { fillOf, Sky, skyLight, WEATHER } from "./sky.ts";
import { places, stance, type Stance } from "./stand.ts";
import { Seat, SPOTS } from "./seat.ts";
import { glassMaterial, keepShare, mirrorMaterial, paneMaterial, screenMaterial, skinMaterial, TANK, windowMaterial, type Under } from "./surface.ts";
import { fromSkin, packed as stored, stock } from "./textures.ts";
import { GAME_CURVE } from "./tone.ts";
import { inside as isInside, OVER, type Coat, type Decal, type Layer, type Project, type Stroke, type Vec3 } from "./types.ts";

Mesh.prototype.raycast = acceleratedRaycast;

export type Tool = "move" | "brush" | "eraser" | "picker";
export type ViewMode = "3d" | "split" | "flat";
/** `house`: plates in the dark. `game`: an airfield in daylight, for the look that follows the game's menus. */
export type Setting = "house" | "game";
/** Room taken by panels that lie over the view, in CSS pixels. */
export type Insets = { left: number; right: number; top: number; bottom: number };
export type Brush = { color: string; radius: number; hardness: number; opacity: number; mirror: boolean; spray: number;
  /** Pixels the brush trails behind the pointer, which irons out a shaky hand. */
  steady: number };
/** Measured from the model, in metres. */
/** The aircraft from above, small, for layer pictures. `at` turns metres into its pixels. */
export type Outline = { image: HTMLCanvasElement; at(x: number, z: number): [number, number]; scale: number; mid: number };
export type Facts = { length: number; span: number; height: number; /** What is across is then its width. */ tank: boolean };
export type PartInfo = { key: string; texture: string; role: Role; size: number; visible: boolean; unlocked: boolean };

/** `point` and `normal` are where paint goes, on the aircraft with its wheels folded; `seen` is where that place is on the screen now. */
export type Hit = { set: PartSet; point: Vector3; normal: Vector3; uv: Vector2; seen: Vector3; facing: Vector3 };
/** One texture to write: what is painted in place of the game's, or on a tank over it. */
export type Sheet = { texture: string; size: number; over: boolean };
type Piece = { set: PartSet; mesh: Mesh; canvas: Canvas | null; normals: WebGLRenderTarget | null; base: WebGLRenderTarget | null; visible: boolean; unlocked: boolean; flat: Mesh | null; usage: ReturnType<Painter["usage"]> | null; stockSize: number;
  /** In the cockpit. Its game textures are shown as they are; what it takes to paint on it is made when somebody does. */
  inside?: boolean; make?: () => void; own?: { dispose(): void }[];
  /** How solid its texture is, small, for a part with holes. */
  alpha?: Uint8Array };

export type StageEvents = {
  /** The layer a stroke should go to; made on demand. */
  layer(): string;
  stroke(layer: string, s: Stroke): void;
  select(id: string | null): void;
  moveDecal(id: string, change: Partial<Decal>, done: boolean): void;
  color(hex: string): void;
  radius(r: number): void;
  parts(p: PartInfo[]): void;
  progress(done: number, of: number): void;
  shared(on: boolean): void;
  /** A right click on a picture, in pixels of the window. */
  menu(id: string, x: number, y: number): void;
  /** Somebody sat down in the cockpit, or got up. */
  seated(on: boolean): void;
  facts(f: Facts, outline: Outline): void;
};

const v3 = (v: Vector3): Vec3 => [v.x, v.y, v.z];

/** What the two looks do with the light. Occlusion reaches as far as the space under a wing. */
const LOOK: Record<Setting, Look> = {
  game: { curve: GAME_CURVE, glow: 0.1, reach: 2.2, depth: 1.15 },
  house: { curve: null, glow: 0, reach: 1.6, depth: 1 },
};
/** Height of the view in degrees. The game's hangar camera, measured in the owner's pictures: 45 degrees across a 16:9 screen, more across a wider one. */
const LENS: Record<Setting, number> = { game: 26.3, house: 32 };
/** An aircraft gets more from its surroundings than they do from the sky: light goes back and forth between it and the slabs. Measured, like the rest. */
const AROUND = 1.45;
/** `config/hangar.blk`: `vertRange -30, 85` and `minCamAlt 0.7`. */
const HIGHEST = 85, LOWEST = -30, ABOVE_GROUND = 0.7;

function outline(model: Model, painter: Painter): Outline {
  const image = document.createElement("canvas"), W = 144, H = 96;
  image.width = W; image.height = H;
  const { pixels, scale, mid } = painter.silhouette(model.sets.filter((s) => s.role === "body"), model.min, model.max, W, H);
  image.getContext("2d")!.putImageData(pixels, 0, 0);
  return { image, scale, mid, at: (x, z) => [W / 2 + (x - mid) * scale, H / 2 + z * scale] };
}

export class Stage {
  readonly renderer: WebGLRenderer;
  readonly painter: Painter;
  tool: Tool = "move";
  brush: Brush = { color: "#e2622a", radius: 0.12, hardness: 0.7, opacity: 1, mirror: false, spray: 0, steady: 0 };
  mode: ViewMode = "3d";
  selected: string | null = null;

  private scene = new Scene();
  private camera = new PerspectiveCamera(LENS.house, 1, 0.1, 400);
  /** Which model the view holds, once every part of it is there. */
  loaded = "";
  private orbit: OrbitControls;
  private flatScene = new Scene();
  private flatCamera = new OrthographicCamera(0, 1, 0, 1, -1, 1);
  private flatView = { x: 0.5, y: 0.5, zoom: 1 };
  private flatKey = "";
  private ray = new Raycaster();
  private key = new DirectionalLight();
  private envTarget: WebGLRenderTarget | null = null;
  private lighting: Lighting = "studio";
  private floor: Floor | Airfield | null = null;
  /** Wheels out, for looking at it; folded, for painting a door that is shut in flight. */
  private wheels = true;
  private stands: Stance = { x: 0, y: 0, tilt: 0, kind: "none", touch: [] };
  private setting: Setting = "house";
  private insets: Insets = { left: 0, right: 0, top: 0, bottom: 0 };
  private name = new Name();
  private sky = new Sky();
  private film = new Film();
  /** How many of the passes of a still picture are done. */
  private done = 0;
  /** What stands around the aircraft, when it is not the stage's own ground. See `surround`. */
  private around: Object3D | null = null;
  /** The surroundings as light: what the aircraft mirrors and what its shaded side is lit by. */
  private mirror: WebGLRenderTarget | null = null;
  private mirrorDue = false;
  private canopy = new Canopy();
  private canopyDue = false;
  private glide: { from: [Vector3, Vector3]; to: [Vector3, Vector3]; since: number } | null = null;
  private ambient = new AmbientLight("#ffffff", 0.12);
  private top = new DirectionalLight("#ffffff", 1);
  private rake = new DirectionalLight("#efeaff", 0.8);
  /** Loading: how much is there, and how far the light in the ground has caught up. */
  private wave = { goal: 0, at: 0 };
  /** Fixed sun, or null in the hangar, where the lamp comes with you so no side is ever too dark to paint. */
  private sun: Vector3 | null = null;
  private pieces: Piece[] = [];
  private model: Model | null = null;
  private layers: Layer[] = [];
  private images = new Map<string, Texture | "loading">();
  private live: Live | null = null;
  private dirty = new Set<string>();
  private needsDraw = true;
  private frame = 0;
  private svg: SVGSVGElement;
  private cursor: SVGEllipseElement;
  private box: SVGPolygonElement;
  private grips: SVGCircleElement[] = [];
  private stem: SVGLineElement;
  private drag: null | { kind: "decal" | "scale" | "rotate" | "pan"; id?: string; start: Decal | null; x: number; y: number; grab?: Vector3 } = null;
  private looking: { x: number; y: number; lean: boolean } | null = null;
  /** Where the brush is, which trails the pointer when a steady hand is on; and where the last stroke ended. */
  private pen = { x: 0, y: 0 };
  private lastSpot: { x: number; y: number } | null = null;
  private loadId = 0;
  /** An aircraft has been shown before. */
  private framed = false;
  private hidden = false;
  private gone = false;
  private resizer: ResizeObserver;
  /** The cockpit, once it has been fetched; whether somebody sits in it; and the outside of the aircraft as seen from there. */
  private seat: Seat | null = null;
  private sitting = false;
  /** `wall` is what of it is within reach, as something to paint on: older aircraft have the walls of the cockpit in the texture of their skin. */
  private shell: { mesh: Mesh; like: Piece; set: PartSet; wall: Mesh | null }[] = [];
  private fetching: Promise<boolean> | null = null;
  private project: (Pick<Project, "model" | "base" | "layers"> & { vehicle?: string }) | null = null;
  /** Where the camera outside was. */
  private outside: { position: Vector3; fov: number; near: number; far: number } | null = null;
  private rightDown: { x: number; y: number } | null = null;

  constructor(private host: HTMLElement, private on: StageEvents) {
    this.renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: false, powerPreference: "high-performance" });
    for (const e of ["WEBGL_compressed_texture_s3tc", "EXT_texture_compression_bptc", "EXT_color_buffer_float", "EXT_color_buffer_half_float"]) this.renderer.extensions.has(e);
    // The curve comes at the very end, in post.ts.
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    const el = this.renderer.domElement;
    el.className = "stage-canvas";
    el.tabIndex = 0;
    host.append(el);
    // Every texture is gone after this. The project is saved, so starting the page again is the honest recovery.
    el.addEventListener("webglcontextlost", () => { if (!this.gone) setTimeout(() => location.reload(), 400); });
    this.painter = new Painter(this.renderer, (n) => this.image(n));

    this.orbit = new OrbitControls(this.camera, el);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.12;
    this.orbit.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
    this.orbit.addEventListener("change", () => (this.needsDraw = true));

    for (const l of [this.key, this.top, this.rake]) l.layers.enableAll();
    this.ray.layers.enableAll();
    this.scene.add(this.sky.mesh, this.key, this.key.target, this.top, this.top.target, this.rake, this.rake.target, this.name.mesh, this.ambient);
    this.ambient.layers.enableAll();
    prepare(this.renderer, this.camera);
    nest(this.key); nest(this.top);
    this.light("studio");

    const NS = "http://www.w3.org/2000/svg";
    this.svg = document.createElementNS(NS, "svg");
    this.svg.setAttribute("class", "stage-overlay");
    const make = <K extends keyof SVGElementTagNameMap>(k: K, cls: string) => { const e = document.createElementNS(NS, k); e.setAttribute("class", cls); this.svg.append(e); return e; };
    this.box = make("polygon", "decal-box");
    this.stem = make("line", "decal-stem");
    for (let i = 0; i < 5; i++) { const g = make("circle", i < 4 ? "grip" : "grip rotate"); g.setAttribute("r", i < 4 ? "6" : "7"); g.dataset.grip = String(i); this.grips.push(g); }
    this.cursor = make("ellipse", "brush-cursor");
    host.append(this.svg);

    // Capture phase: a tool that uses the press takes it before the orbit controls see it.
    host.addEventListener("pointerdown", this.down, { capture: true });
    host.addEventListener("pointermove", this.move);
    window.addEventListener("pointerup", this.up);
    window.addEventListener("pointercancel", this.up);
    host.addEventListener("pointerleave", this.leave);
    host.addEventListener("wheel", this.wheel, { capture: true, passive: false });
    host.addEventListener("contextmenu", this.noMenu);
    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    this.resize();
    this.tick();
  }

  destroy() {
    this.gone = true;
    cancelAnimationFrame(this.frame);
    this.loadId++;
    this.resizer.disconnect();
    window.removeEventListener("pointerup", this.up);
    window.removeEventListener("pointercancel", this.up);
    this.unload();
    this.images.forEach((t) => t !== "loading" && t.dispose());
    this.painter.releaseScratch();
    this.envTarget?.dispose();
    this.mirror?.dispose(); this.sky.dispose(); this.film.dispose(); this.canopy.dispose(); give(this.key, false); give(this.top, false);
    this.orbit.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.svg.remove();
  }

  // ---- view ------------------------------------------------------------------------------------------------------

  private get size() { return { w: this.host.clientWidth || 1, h: this.host.clientHeight || 1 }; }
  /** Horizontal extent of the 3D view and of the flat view, in CSS pixels. */
  private get panes() {
    const { w } = this.size;
    return { solid: this.mode === "flat" ? 0 : this.mode === "split" ? Math.round(w / 2) : w, flat: this.mode === "3d" ? 0 : this.mode === "split" ? w - Math.round(w / 2) : w };
  }

  private resize() {
    const { w, h } = this.size;
    this.renderer.setSize(w, h, false);
    this.svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    const wide = Math.max(1, this.panes.solid), i = this.insets;
    this.camera.aspect = wide / h;
    // Panels cover part of the picture: move its middle to the middle of what is left.
    if (this.mode === "3d" && (i.left || i.right || i.top || i.bottom)) this.camera.setViewOffset(wide, h, (i.right - i.left) / 2, (i.bottom - i.top) / 2, wide, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.needsDraw = true;
  }

  /** How wide the free part of the view is, in heights of the whole view. */
  private get room() {
    const { h } = this.size, i = this.mode === "3d" ? this.insets : { left: 0, right: 0, top: 0, bottom: 0 }, wide = (this.panes.solid - i.left - i.right) / h, tall = (h - i.top - i.bottom) / h;
    return Math.max(0.3, Math.min(1.5 * tall, Math.max(0.6 * tall, wide)));
  }

  setInsets(next: Insets) {
    const was = this.insets;
    if ((Object.keys(next) as (keyof Insets)[]).every((k) => Math.abs(next[k] - was[k]) < 1)) return;
    const before = this.room;
    this.insets = next;
    this.resize();
    if (!this.sitting) this.camera.position.sub(this.orbit.target).multiplyScalar(before / this.room).add(this.orbit.target);
  }

  private leaving = 0;
  setSetting(next: Setting) {
    if (next === this.setting) return;
    this.setting = next;
    // The map takes half a gigabyte: given back when the other look stays.
    clearTimeout(this.leaving);
    if (next === "house") this.leaving = window.setTimeout(leaveMap, 45000);
    this.name.mesh.visible = false;
    this.light(this.lighting);
    if (this.model) { this.ground(this.model); this.support(); this.wave = { goal: 1.2, at: 1.2 }; this.view("three-quarter"); }
  }

  setMode(m: ViewMode) {
    const before = this.panes.solid ? this.room : 0;
    this.mode = m;
    this.cursor.style.display = "none";
    this.resize();
    // Keep the whole aircraft in a narrower view.
    if (before && this.panes.solid && !this.sitting) this.camera.position.sub(this.orbit.target).multiplyScalar(before / this.room).add(this.orbit.target);
  }

  light(which: Lighting) {
    const game = this.setting === "game";
    this.lighting = which;
    if (game) {
      const w = WEATHER[which];
      this.sun = new Vector3(...w.sun);
      // A lamp of strength pi shows white paint as white.
      this.key.intensity = Math.PI;
      this.key.color.setRGB(...w.key);
      this.key.shadow.bias = w.wide - 1;
      this.scene.background = null;
      this.scene.environmentIntensity = 1;
      this.scene.fog = new FogExp2(new Color().setRGB(...w.haze), 0.0022);
      this.ambient.intensity = 0;
      void skyLight(this.renderer, which).then((e) => {
        if (this.gone || this.setting !== "game" || this.lighting !== which) { e.target.dispose(); return; }
        this.envTarget?.dispose();
        this.envTarget = e.target;
        this.scene.environment = e.target.texture;
        this.sky.set(which, e.map);
        this.mirrorDue = true;
        this.needsDraw = true;
      }).catch((e) => console.warn("sky", e));
    } else {
      const e = environment(this.renderer, which);
      this.envTarget?.dispose();
      this.envTarget = e.target;
      this.scene.environment = e.target.texture;
      this.scene.environmentIntensity = e.intensity;
      this.scene.background = e.back;
      this.scene.backgroundBlurriness = 0.25;
      this.scene.fog = null;
      this.sky.mesh.visible = false;
      this.sun = which === "studio" ? null : new Vector3(...e.sun);
      if (this.sun) this.key.position.copy(this.sun);
      this.key.intensity = e.key;
      this.key.color.set(e.keyColor);
      this.top.intensity = which === "studio" ? 1.9 : 0.8;
      this.rake.intensity = which === "studio" ? 0.8 : 0;
      this.ambient.intensity = 0.12;
      this.reflect(null);
    }
    // Outside the sun throws the shadow; over the plates the lamp above does, which is what sets the wheels on the ground.
    this.key.castShadow = game;
    this.top.castShadow = !game;
    give(this.key, game); give(this.top, !game);
    this.top.visible = this.rake.visible = !game;
    this.stand.visible = game;
    this.touchShadows();
    // The light and the ground both change with the weather.
    if (game && this.floor instanceof Airfield && this.model) { this.ground(this.model); this.support(); }
    else this.floor?.open(which !== "studio");
    this.flatScene.background = new Color("#000000");
    this.needsDraw = true;
  }

  /** Something that throws a shadow has come, gone or moved. */
  touchShadows() {
    this.key.shadow.needsUpdate = this.top.shadow.needsUpdate = this.renderer.shadowMap.needsUpdate = true;
    this.mirrorDue = this.canopyDue = this.setting === "game";
    this.needsDraw = true;
  }

  /**
   * The one place where a scene is plugged in for the War Thunder look: the game's own hangar, or null for the ground drawn here. Its
   * matrix must put the aircraft's stand at the origin with the aircraft's axes; the stage only tilts it with the ground. Every
   * MeshStandardMaterial in it gets the sun, the sky, shadows, occlusion, blur and curve. Call `touchShadows` when more of it arrives.
   */
  surround(group: Object3D | null) {
    this.around?.removeFromParent();
    this.around = group;
    if (group) { this.settle(group); this.place(); }
    this.bare();
    this.touchShadows();
  }
  /** With a scene plugged in, the ground drawn here goes; the jacks beside it, its second child, stay. */
  private bare() { if (this.floor instanceof Airfield) this.floor.group.children[0].visible = !this.around; }
  /** See-through things must not claim to be lit by the sky (see post.ts). Also for parts that arrive later. */
  settle(group: Object3D) { group.traverse((o) => { const m = (o as Mesh).material; for (const x of Array.isArray(m) ? m : m ? [m] : []) if (x.transparent) keepShare(x); }); }
  private stand = new Object3D();
  private place() {
    if (!this.around || !this.model) return;
    const s = this.stands, up = s.kind !== "none";
    // The game puts a model's own origin over its stand; the ground is where the wheels are, and leans with them.
    this.stand.position.set(0, up ? s.y - Math.tan(s.tilt) * s.x : this.floor instanceof Airfield ? this.floor.y : this.model.min[1], 0);
    this.stand.rotation.z = up ? s.tilt : 0;
    if (this.around.parent !== this.stand) this.stand.add(this.around);
    if (this.stand.parent !== this.scene) this.scene.add(this.stand);
  }

  /** Let the aircraft mirror this instead of the open sky. */
  private reflect(t: WebGLRenderTarget | null) {
    const was = this.mirror;
    this.mirror = t;
    for (const p of this.pieces) this.reflects(p);
    was?.dispose();
  }
  private reflects(p: Piece) { const m = p.mesh.material as MeshStandardMaterial, to = this.mirror?.texture ?? null; if (!m.envMap !== !to) m.needsUpdate = true; m.envMap = to; m.envMapIntensity = AROUND; }

  /** What the light needs to know about a scene that has changed. Not while parts still arrive. */
  private survey() {
    if (this.setting !== "game" || !this.loaded || !this.model || !this.sky.mesh.visible) return false;
    const due = this.mirrorDue || this.canopyDue, m = this.model, s = this.stands;
    if (this.canopyDue) {
      this.canopyDue = false;
      const x = (m.min[0] + m.max[0]) / 2, y = s.kind === "none" ? (this.floor instanceof Airfield ? this.floor.y : m.min[1]) : s.y + Math.tan(s.tilt) * (x - s.x);
      this.canopy.bake(this.renderer, this.pieces.filter((p) => p.visible && p.canvas && p.set.role !== "cockpit").map((p) => p.mesh.geometry), x, y, s.kind === "none" ? 0 : s.tilt, Math.max(m.max[0] - m.min[0], m.max[2] - m.min[2]) * 0.5 + 6);
    }
    if (this.mirrorDue) this.lookAround();
    return due;
  }
  /** A look around from where the aircraft stands, without the aircraft but with its shadow. */
  private lookAround() {
    const m = this.model, r = this.renderer;
    this.mirrorDue = false;
    if (!m || !this.sky.mesh.visible) return;
    const cube = new WebGLCubeRenderTarget(128, { type: HalfFloatType }), eye = new CubeCamera(0.4, 700, cube), s = this.stands, x = (m.min[0] + m.max[0]) / 2, ground = s.kind === "none" ? m.min[1] : s.y + Math.tan(s.tilt) * (x - s.x);
    eye.position.set(x, Math.max(ground + 1.6, (m.min[1] + m.max[1]) / 2), 0);
    eye.layers.enableAll(); eye.layers.disable(LAYER.aircraft);
    this.sky.fill = fillOf(WEATHER[this.lighting]);
    // From one point the aircraft's shadow fills the ground; most of its skin sees past it.
    this.key.shadow.intensity = 0.15;
    eye.update(r, this.scene);
    this.key.shadow.intensity = 1;
    this.sky.fill = null;
    const gen = new PMREMGenerator(r);
    this.reflect(gen.fromCubemap(cube.texture));
    gen.dispose(); cube.dispose();
  }

  /** Hold the ground back while somebody is painting. */
  private calm = false;
  setCalm(on: boolean) { this.calm = on; if (this.floor) this.floor.quiet = on ? 0.42 : 0.9; this.needsDraw = true; }

  setName(text: string) { void this.name.set(this.setting === "game" ? "" : text).then(() => { this.needsDraw = true; }); }

  view(from: "three-quarter" | "left" | "right" | "top" | "bottom" | "front" | "back", glide = false) {
    if (!this.model) return;
    this.rise();
    const { min, max } = this.model, game = this.setting === "game", s = this.stands;
    const c = new Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, 0);
    const span = Math.max(max[0] - min[0], (max[2] - min[2]) * 1.05);
    const dir = { "three-quarter": [0.95, 0.42, 1.0], left: [0, 0.03, -1], right: [0, 0.03, 1], top: [0, 1, 0.001], bottom: [0, -1, 0.001], front: [1, 0.05, 0], back: [-1, 0.12, 0] }[from];
    this.camera.fov = LENS[this.setting];
    let away = (span / 2 / Math.tan((this.camera.fov * Math.PI) / 360) / this.room) * (from === "top" || from === "bottom" ? 1.3 : 1.14);
    if (game && from === "three-quarter") {
      // Where the game's own camera stands: from the left in front, a man's height and a half above the ground, close enough to fill a wide screen.
      dir.splice(0, 3, 0.863, 0.1, -0.499);
      // Beside a list, and for painting, all of it has to be in the picture.
      away *= this.calm || this.insets.left > 400 ? 0.82 : 0.6;
      const ground = s.kind === "none" ? min[1] : s.y + Math.tan(s.tilt) * (c.x - s.x);
      c.y = ground + (c.y - ground) * 0.75;
    }
    // Measured from the ground, not from an aircraft that sits on its tail: or "rear" would be below the ground, and "top" turned sideways.
    const lean = s.kind === "none" ? 0 : s.tilt, to = c.clone().addScaledVector(new Vector3(...(dir as Vec3)).normalize().applyAxisAngle(new Vector3(0, 0, 1), lean), away);
    this.camera.near = span / 200;
    this.camera.far = game ? Math.max(1200, span * 40) : span * 20;
    this.orbit.minDistance = span / 30;
    this.orbit.maxDistance = span * (game ? 2.9 : 4);
    this.camera.updateProjectionMatrix();
    this.glide = glide ? { from: [this.orbit.target.clone(), this.camera.position.clone().sub(this.orbit.target)], to: [c, to.clone().sub(c)], since: performance.now() } : null;
    if (!glide) { this.orbit.target.copy(c); this.camera.position.copy(to); }
    this.limit();
    this.orbit.update();
    this.needsDraw = true;
  }

  /** From the last aircraft to this one in one movement: the point looked at moves, the camera swings around it. */
  private gliding() {
    const g = this.glide;
    if (!g) return;
    const t = Math.min(1, (performance.now() - g.since) / 900), k = 1 - (1 - t) ** 3, [a, b] = [g.from[1], g.to[1]], turn = new Quaternion().setFromUnitVectors(a.clone().normalize(), b.clone().normalize());
    this.orbit.target.lerpVectors(g.from[0], g.to[0], k);
    this.camera.position.copy(a).normalize().applyQuaternion(new Quaternion().slerp(turn, k)).multiplyScalar(a.length() ** (1 - k) * b.length() ** k).add(this.orbit.target);
    if (t >= 1) this.glide = null;
    this.needsDraw = true;
  }

  /** How low and how high the camera may go. Painting needs the belly, looking does not: then it stays above the ground. */
  private limit() {
    const o = this.orbit, free = this.setting !== "game" || this.calm || !this.model;
    let low = free ? 180 : 90 - LOWEST;
    if (!free) {
      const s = this.stands, m = this.model!, away = this.camera.position.distanceTo(o.target);
      const up = s.kind === "none" ? o.target.y - (this.floor instanceof Airfield ? this.floor.y : m.min[1]) : (o.target.y - s.y) * Math.cos(s.tilt) - (o.target.x - s.x) * Math.sin(s.tilt);
      low = Math.min(low, (Math.acos(Math.min(1, Math.max(-1, (ABOVE_GROUND - up) / Math.max(away, 0.01)))) * 180) / Math.PI);
    }
    o.minPolarAngle = free ? 0 : ((90 - HIGHEST) * Math.PI) / 180;
    o.maxPolarAngle = (low * Math.PI) / 180;
  }

  // ---- loading ---------------------------------------------------------------------------------------------------

  private unload() {
    this.rise();
    for (const s of this.shell) { this.scene.remove(s.mesh); s.mesh.geometry.dispose(); s.set.paint?.dispose(); s.wall?.geometry.dispose(); }
    this.shell = []; this.seat = null; this.fetching = null;
    for (const p of this.pieces) {
      p.own?.forEach((t) => t.dispose());
      this.scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      (p.mesh.material as Material).dispose();
      if (p.canvas) this.painter.dispose(p.canvas);
      p.base?.dispose();
      p.normals?.dispose();
      p.set.geometry.dispose();
      p.set.paint?.dispose();
      if (p.flat) { p.flat.geometry.dispose(); }
    }
    this.pieces = [];
    this.flatScene.clear();
    if (this.floor) { this.scene.remove(this.floor.group); this.floor.dispose(); this.floor = null; }
  }

  async load(project: Pick<Project, "model" | "base" | "layers"> & { vehicle?: string }, options: { preview?: boolean } = {}) {
    const id = ++this.loadId;
    this.loaded = "";
    const model = readModel(await bytes("mesh", { model: project.model, vehicle: project.vehicle }));
    if (id !== this.loadId) return;
    this.unload();
    this.model = model;
    this.layers = project.layers;
    this.project = project;

    const again = !!this.framed && this.setting === "game";
    this.ground(model);
    // In the game the camera moves over while the next aircraft appears.
    if (again) this.view("three-quarter", true);
    this.wave = { goal: 0.001, at: 0.001 };
    let done = 0;
    const wanted = model.sets.filter((s) => s.role !== "stores" || !options.preview);
    this.on.progress(0, wanted.length);
    // Bodies first, so the aircraft appears before its small parts.
    wanted.sort((a, b) => Number(b.role === "body") - Number(a.role === "body"));
    await Promise.all(wanted.map(async (set) => {
      const piece = await this.prepare(set, project, !!options.preview).catch((e) => (console.warn(set.texture, e), null));
      if (id !== this.loadId || !piece) return;
      this.reflects(piece);
      this.pieces.push(piece);
      this.scene.add(piece.mesh);
      this.applyParts(piece);
      if (piece.canvas) this.dirty.add(set.key);
      this.needsDraw = true;
      this.on.progress(++done, wanted.length);
      this.wave.goal = (done / wanted.length) * 1.2;
    }));
    if (id !== this.loadId) return;
    // What was painted in the cockpit has to be there for an export, whether or not anybody looks at it.
    if (!options.preview && project.layers.some((l) => (l.kind === "paint" ? l.strokes.some((s) => isInside(s.sets)) : isInside(l.sets)))) { await this.cockpit(); if (id !== this.loadId) return; }
    this.loaded = model.name;
    this.support();
    if (!again) this.view("three-quarter");
    this.framed = true;
    this.flatKey = this.pieces.filter((p) => p.canvas && p.set.role === "body").sort((a, b) => b.set.area - a.set.area)[0]?.set.key ?? "";
    this.report();
  }

  private async prepare(set: PartSet, project: Pick<Project, "base">, preview: boolean): Promise<Piece> {
    if (set.role === "glass") {
      const mesh = new Mesh(this.viewGeometry(set), glassMaterial(set.opacity));
      mesh.renderOrder = 3;
      mesh.layers.set(LAYER.aircraft);
      mesh.receiveShadow = false;
      return { set, mesh, canvas: null, normals: null, base: null, visible: true, unlocked: false, flat: null, usage: null, stockSize: 0 };
    }
    if (set.camo) return this.armour(set, project, preview);
    // Some skins of aircraft are written the way those of tanks are.
    const file = (name: string) => project.base?.files[name] ?? project.base?.files[name + OVER];
    const load = (name: string) => (file(name) ? fromSkin(project.base!.skin, file(name)!, project.base!.live).catch(() => stock(name)) : stock(name));
    const [color, packed] = await Promise.all([load(set.texture), set.normal ? load(set.normal).catch(() => null) : null]);
    const stockSize = Math.max(color.image.width, color.image.height);
    const limit = set.role === "body" ? (preview ? 2048 : 4096) : 1024;
    const size = Math.max(256, Math.min(limit, stockSize));
    const base = this.painter.resample(color, size);
    color.dispose();
    let normals: WebGLRenderTarget | null = null;
    if (packed) { normals = this.painter.resample(packed, size); packed.dispose(); }
    // The finish is painted into a copy of the surface texture, so it needs one of the same size.
    const canvas = this.painter.create(set, base.texture, size, normals?.texture ?? null);
    const mesh = new Mesh(this.viewGeometry(set), skinMaterial(canvas.out.texture, normals?.texture ?? null, set));
    mesh.renderOrder = 2;
    mesh.layers.set(LAYER.aircraft);
    mesh.castShadow = mesh.receiveShadow = true;
    return { set, mesh, canvas, normals, base, visible: set.role !== "stores", unlocked: set.role === "body", flat: null, usage: null, stockSize };
  }

  /** A part of a tank. Its own texture stays as it is; the canvas begins empty and lies over that and over the camouflage, as in the game. */
  private async armour(set: PartSet, project: Pick<Project, "base">, preview: boolean): Promise<Piece> {
    const own: { dispose(): void }[] = [], base = project.base;
    const open = async (name: string) => {
      const from = base?.files[name];
      if (from) { const t = await fromSkin(base.skin, from, base.live).catch(() => null); if (t) { const size = Math.max(t.image.width, t.image.height), r = this.painter.resample(t, Math.min(4096, size)); t.dispose(); own.push(r); return { texture: r.texture as Texture, size }; } }
      const t = await stored(name); own.push(t); return { texture: t as Texture, size: Math.max(t.image.width, t.image.height) };
    };
    const over = base?.files[set.texture + OVER];
    const [color, relief, camo, ao, laid] = await Promise.all([open(set.texture), set.normal ? open(set.normal).catch(() => null) : null, open(set.camo!), set.ao ? open(set.ao).catch(() => null) : null, over ? fromSkin(base!.skin, over, base!.live).catch(() => null) : null]);
    const stockSize = Math.max(color.size, laid ? Math.max(laid.image.width, laid.image.height) : 0), limit = set.role === "body" ? (preview ? 2048 : 4096) : 1024;
    // Looked at without a skin there is no paint at all, and nothing to keep room for.
    const size = preview && !laid ? 16 : Math.max(256, Math.min(limit, stockSize));
    const under: Under = { own: color.texture, camo: camo.texture, ao: ao?.texture }, skin = laid && this.painter.resample(laid, size);
    laid?.dispose();
    if (skin) own.push(skin);
    const canvas = this.painter.create(set, skin?.texture ?? this.painter.clean, size, relief?.texture ?? null, under);
    const mesh = new Mesh(this.viewGeometry(set), skinMaterial(canvas.out.texture, relief?.texture ?? null, set, under));
    mesh.renderOrder = 2;
    mesh.layers.set(LAYER.aircraft);
    mesh.castShadow = mesh.receiveShadow = true;
    return { set, mesh, canvas, normals: null, base: null, visible: set.role !== "stores", stockSize, own, flat: null, usage: null,
      // What comes with a modification is out of sight here, and takes the paint all the same: in a battle it may be there.
      unlocked: set.role === "body" || (set.role === "stores" && !!set.army) };
  }

  // ---- the cockpit -----------------------------------------------------------------------------------------------

  get seated() { return this.sitting; }

  /** Fetch the cockpit, once for each aircraft. Says whether there is one. */
  private cockpit(): Promise<boolean> {
    const p = this.project;
    if (!p?.vehicle) return Promise.resolve(false);
    return (this.fetching ??= this.furnish(p.vehicle, p).catch((e) => { this.fetching = null; throw e; }));
  }
  private async furnish(vehicle: string, project: NonNullable<Stage["project"]>) {
    const id = this.loadId, raw = await bytes("cockpit", { vehicle, model: project.model }).catch((e: Error) => { if (/no cockpit/.test(e.message)) return null; throw e; });
    if (!raw || id !== this.loadId) return false;
    const model = readModel(raw), outer = this.pieces.filter((p) => p.canvas), pieces: Piece[] = [];
    const wanted = model.sets.filter((s) => !(s.blend && /dirt/.test(s.texture)));
    let done = 0;
    await Promise.all(wanted.map(async (set) => {
      // The outside of the aircraft, which a cockpit brings along: it wears what is being painted out there.
      const like = set.texture ? outer.find((p) => p.set.texture === set.texture && p.set.cutout === set.cutout && p.set.role !== "cockpit") ?? outer.find((p) => p.set.texture === set.texture && p.set.role !== "cockpit") : undefined;
      if (like) { const mesh = new Mesh(set.geometry, like.mesh.material); mesh.renderOrder = 2; this.shell.push({ mesh, like, set, wall: null }); }
      else {
        const piece = await this.fit(set, project).catch((e) => (console.warn(set.texture, e), null));
        if (piece && id === this.loadId) pieces.push(piece);
      }
      this.on.progress(++done, wanted.length);
    }));
    if (id !== this.loadId) return false;
    for (const { mesh } of this.shell) { mesh.layers.set(LAYER.aircraft); mesh.castShadow = mesh.receiveShadow = true; mesh.visible = false; this.scene.add(mesh); }
    for (const p of pieces) {
      // A hundred thousand triangles at a time, so the window goes on answering.
      if (p.make) { p.set.geometry.boundsTree ??= new MeshBVH(p.set.geometry, { indirect: true }); await new Promise((r) => setTimeout(r)); if (id !== this.loadId) return false; }
      p.mesh.visible = false;
      this.reflects(p);
      this.pieces.push(p);
      this.scene.add(p.mesh);
      if (p.make) this.dirty.add(p.set.key);
    }
    this.seat = new Seat(new Vector3(...model.eye!));
    for (const s of this.shell) {
      s.wall = this.reachable(s.set, this.seat.eye);
      // Two parts of the outside may share a texture; the walls are drawn once.
      if (s.like.canvas && s.like.set.role === "body" && !s.like.canvas.extra) s.like.canvas.extra = s.set;
    }
    this.report();
    return true;
  }

  /** The triangles of a part within two and a half metres of the pilot. */
  private reachable(set: PartSet, eye: Vector3) {
    const P = set.geometry.getAttribute("position").array, I = set.geometry.index!.array, near: number[] = [], r = 2.5;
    for (let i = 0; i < I.length; i += 3) { const k = I[i] * 3; if (Math.abs(P[k] - eye.x) < r && Math.abs(P[k + 1] - eye.y) < r && Math.abs(P[k + 2] - eye.z) < r) near.push(I[i], I[i + 1], I[i + 2]); }
    if (!near.length) return null;
    const g = new BufferGeometry();
    for (const n of ["position", "normal", "uv"]) g.setAttribute(n, set.geometry.getAttribute(n));
    g.setIndex(near);
    g.boundsTree = new MeshBVH(g, { indirect: true });
    return new Mesh(g, new MeshBasicMaterial({ side: DoubleSide }));
  }

  /** One part of the cockpit, showing the game's own texture until it is painted on. */
  private async fit(set: PartSet, project: Pick<Project, "base">): Promise<Piece> {
    const piece = (material: Material, more: Partial<Piece> = {}): Piece => {
      const mesh = new Mesh(set.geometry, material);
      mesh.layers.set(LAYER.aircraft);
      mesh.renderOrder = material.transparent ? 3 : 2;
      mesh.castShadow = mesh.receiveShadow = !material.transparent;
      return { set, mesh, canvas: null, normals: null, base: null, visible: true, unlocked: false, flat: null, usage: null, stockSize: 0, inside: true, ...more };
    };
    if (!set.texture) return piece(set.kind === "screen" ? screenMaterial() : set.kind === "mirror" ? mirrorMaterial() : windowMaterial(set.opacity));
    const own: { dispose(): void }[] = [], file = (name: string) => project.base?.files[name];
    const open = async (name: string) => {
      const from = file(name);
      if (from) { const t = await fromSkin(project.base!.skin, from, project.base!.live).catch(() => null); if (t) { const r = this.painter.resample(t, Math.min(4096, Math.max(t.image.width, t.image.height))); t.dispose(); own.push(r); return { texture: r.texture as Texture, size: r.width }; } }
      const t = await stored(name); own.push(t); return { texture: t as Texture, size: Math.max(t.image.width, t.image.height) };
    };
    const [color, relief] = await Promise.all([open(set.texture), set.normal && !set.pane ? open(set.normal).catch(() => null) : null]);
    const material = set.pane ? paneMaterial(color.texture, set.opacity) : skinMaterial(color.texture, relief?.texture ?? null, set);
    // The game's empty glass is a few pixels large. A picture on it needs more.
    const size = set.pane ? 4096 : Math.max(256, Math.min(4096, color.size)), made = piece(material, { stockSize: size, own, unlocked: true });
    made.make = () => {
      if (!set.pane && relief) made.normals = this.painter.resample(relief.texture, size);
      made.canvas = this.painter.create(set, color.texture, size, made.normals?.texture ?? null);
      const u = material.userData as { uSkin: { value: Texture }; uWet?: { value: number } };
      u.uSkin.value = made.canvas.out.texture;
      if (u.uWet) u.uWet.value = 1;
      made.make = undefined;
    };
    return made;
  }

  /** Into the pilot's seat. Says whether this aircraft has one. */
  async sit(): Promise<boolean> {
    if (this.sitting) return true;
    if (!(await this.cockpit()) || !this.seat) return false;
    const c = this.camera;
    this.glide = null;
    this.outside = { position: c.position.clone(), fov: c.fov, near: c.near, far: c.far };
    this.sitting = true;
    this.orbit.enabled = false;
    this.change();
    return true;
  }
  /** Out of the seat again, to where the camera was. */
  rise() {
    if (!this.sitting) return;
    const c = this.camera, o = this.outside;
    this.sitting = false;
    this.orbit.enabled = true;
    this.looking = null;
    const tilt = this.stands.kind === "none" ? 0 : this.stands.tilt;
    c.up.set(-Math.sin(tilt), Math.cos(tilt), 0);
    if (o) { c.position.copy(o.position); c.fov = o.fov; c.near = o.near; c.far = o.far; c.updateProjectionMatrix(); }
    this.change();
  }
  private change() {
    for (const p of this.pieces) p.mesh.visible = this.shows(p);
    for (const s of this.shell) s.mesh.visible = this.sitting && s.like.visible;
    this.cursor.style.display = "none";
    this.touchShadows();
    this.on.seated(this.sitting);
  }
  private shows(p: Piece) { return p.visible && !!p.inside === this.sitting; }
  /** Turn to a picture in the cockpit. */
  lookAt(l: Decal) { if (this.sitting) { this.seat!.look(new Vector3(...l.position)); this.needsDraw = true; } }
  /** To the same place on the other side of the aircraft. */
  cross() {
    if (this.sitting) this.seat!.yaw *= -1;
    else { const c = this.camera.position.clone().sub(this.orbit.target), to = c.clone(); to.z *= -1; const t = this.orbit.target.clone(), u = t.clone(); u.z *= -1; this.glide = { from: [t, c], to: [u, to], since: performance.now() }; }
    this.needsDraw = true;
  }
  /** Parts of the cockpit within reach of a point; glass only if it is glass that is touched. */
  private near(point: Vector3, reach: number, like: PartSet) {
    if (!(this.pieces.find((p) => p.set === like) ?? this.shell.find((s) => s.set === like)?.like)?.unlocked) return [];
    if (like.pane) return [like.key];
    return this.pieces.filter((p) => p.inside && p.visible && p.unlocked && !p.set.pane && p.set.geometry.boundsTree && (p.set === like || (p.set.geometry.boundsTree as MeshBVH).closestPointToPoint(point, undefined, 0, reach))).map((p) => p.set.key)
      // The skin comes along only for a stroke that began on it: everywhere else it is the other side of the wall.
      .concat(this.shell.filter((s) => s.set === like).map((s) => s.set.key));
  }
  /** Parts a picture would be on if it were on the other side. */
  opposite(l: Decal) {
    if (!isInside(l.sets)) return l.sets;
    const at = new Vector3(l.position[0], l.position[1], -l.position[2]), like = this.pieces.find((p) => p.inside && l.sets.includes(p.set.key));
    const near = this.pieces.filter((p) => p.inside && p.set.pane === like?.set.pane && p.set.geometry.boundsTree && (p.set.geometry.boundsTree as MeshBVH).closestPointToPoint(at, undefined, 0, 0.04)).map((p) => p.set.key);
    return near.length ? near : l.sets;
  }

  /**
   * Where a taped picture goes by itself: on the glass beside the pilot, upright, on a piece of texture that nothing else uses, because a
   * picture there would show twice. `w` and `h` in metres. Without such glass, on whatever is beside the pilot.
   */
  tapeSpot(w: number, h: number) {
    if (!this.sitting || !this.seat) return null;
    const eye = this.seat.at, up = new Vector3(0, 1, 0), taken = this.layers.filter((l): l is Decal => l.kind === "decal" && isInside(l.sets) && l.visible);
    let best: { score: number; hit: Hit } | null = null;
    SPOTS.forEach(([yaw, pitch], i) => {
      const s = new Seat(eye); s.yaw = yaw; s.pitch = pitch;
      const hit = this.cast(eye, s.forward);
      if (!hit || hit.point.distanceTo(eye) > 1.6) return;
      const side = new Vector3().crossVectors(up, hit.normal).normalize(), rise = new Vector3().crossVectors(hit.normal, side);
      let good = 0;
      for (const a of [-0.5, -0.25, 0, 0.25, 0.5]) for (const b of [-0.5, -0.25, 0, 0.25, 0.5]) {
        const to = hit.point.clone().addScaledVector(side, a * w).addScaledVector(rise, b * h), q = this.cast(eye, to.clone().sub(eye).normalize());
        if (q && q.set === hit.set && q.normal.dot(hit.normal) > 0.7 && q.point.distanceTo(to) < 0.12) good += this.isShared(q) ? 0.25 : 1;
      }
      const free = taken.some((l) => hit.point.distanceTo(new Vector3(...l.position)) < (l.width + w) * 0.5) ? 0.3 : 1;
      // Half a picture is worth far less than half.
      const score = (good / 25) ** 2 * free * (hit.set.pane ? 1 : 0.45) - i * 0.002;
      if (!best || score > best.score) best = { score, hit };
    });
    const b = best as { score: number; hit: Hit } | null;
    if (!b || b.score < 0.02) return null;
    this.seat.look(b.hit.point);
    this.needsDraw = true;
    return this.spotOf(b.hit, up);
  }

  private viewGeometry(set: PartSet) {
    const g = new BufferGeometry(), down = this.wheels ? set.down : null;
    g.setAttribute("position", down?.position ?? set.geometry.getAttribute("position"));
    g.setAttribute("normal", down?.normal ?? set.geometry.getAttribute("normal"));
    g.setAttribute("uv", set.geometry.getAttribute("uv"));
    if (set.camo) g.setAttribute("camo", set.geometry.getAttribute("camo"));
    const all = set.geometry.index!, shown = set.parts.filter((p) => !p.hidden);
    if (shown.length && shown.length < set.parts.length) {
      const index = new Uint32Array(shown.reduce((n, p) => n + p.count, 0)), from = all.array as Uint32Array;
      shown.reduce((at, p) => (index.set(from.subarray(p.start, p.start + p.count), at), at + p.count), 0);
      g.setIndex(new BufferAttribute(index, 1));
      return g;
    }
    g.setIndex(all);
    // Same triangles, so the search tree made while reading the model serves here too.
    if (!down) g.boundsTree = set.geometry.boundsTree;
    return g;
  }

  /** Let the wheels out or fold them. The paint does not notice. */
  setWheels(out: boolean) {
    if (out === this.wheels) return;
    this.rise();
    this.wheels = out;
    if (!this.model) return;
    for (const p of this.pieces) if (p.set.down) { p.mesh.geometry.dispose(); p.mesh.geometry = this.viewGeometry(p.set); this.applyParts(p); }
    this.ground(this.model);
    this.support();
    this.wave = { goal: 1.2, at: 1.2 };
    this.needsDraw = true;
  }
  /** Walk around the aircraft slowly, for looking and for recording. */
  setTurning(on: boolean) { this.orbit.autoRotate = on; this.orbit.autoRotateSpeed = 0.9; this.needsDraw = true; }
  /** Summer or snow: which of the game's hangars is around the aircraft. */
  setWinter(on: boolean) {
    chooseHangar(on ? "hangar_winter" : "hangar");
    if (this.setting === "game" && this.model) { this.ground(this.model); this.support(); this.needsDraw = true; }
  }
  /** The surroundings are still on their way. */
  get busy() { return this.floor instanceof Airfield && !this.floor.complete; }
  /** Whether what is shown stands on tracks or wheels of its own, and is painted over a camouflage. */
  get tank() { return !!this.model?.tank; }
  /** Whether this aircraft has wheels to let out. */
  get geared() { return !!this.model?.gear; }

  private applyParts(p: Piece) {
    p.mesh.visible = this.shows(p);
    for (const s of this.shell) if (s.like === p) s.mesh.visible = this.sitting && p.visible;
    if (p.inside) { this.touchShadows(); return; }
    // `indirect` leaves the index buffer in its own order.
    if (p.visible) p.mesh.geometry.boundsTree ??= new MeshBVH(p.mesh.geometry, { indirect: true });
    this.touchShadows();
  }

  private ground(model: Model) {
    const { min, max } = model, [length, span, height] = [max[0] - min[0], max[2] - min[2], max[1] - min[1]], big = Math.max(length, span), x = (min[0] + max[0]) / 2;
    this.painter.bounds = { lo: new Vector3(...(min as Vec3)), hi: new Vector3(...(max as Vec3)) };
    if (this.floor) { this.scene.remove(this.floor.group); this.floor.dispose(); }
    const s = (this.stands = stance(model, this.wheels)), up = s.kind !== "none";
    // The aircraft keeps its own axes, because paint is stored in them. What leans is the world around it.
    this.lean(up ? s.tilt : 0);
    const under = up ? s.y + Math.tan(s.tilt) * (x - s.x) : 0;
    if (this.setting === "game") {
      this.floor = new Airfield(length, span, up ? under : min[1] - big * 0.075, x, this.lighting, { renderer: this.renderer, prepare: this.warm, rehearse: this.rehearse }, (all) => { if (this.floor instanceof Airfield) this.settle(this.floor.group); this.touchShadows(); if (all) { this.mirrorDue = false; this.dissolve = 16; this.host.dataset.scene = "whole"; } }, model.name, model.tank);
      this.sunlight(x, (min[1] + max[1]) / 2, big);
    } else {
      this.floor = new Floor(length, span, up ? under : min[1] - height * 0.1, x);
      this.floor.open(this.lighting !== "studio");
    }
    if (up && s.tilt) { const g = this.floor.group, c = Math.cos(s.tilt), n = Math.sin(s.tilt); g.rotation.z = s.tilt; g.position.set(x - (x * c - under * n), under - (x * n + under * c), 0); }
    if (this.floor instanceof Airfield) this.floor.settle();
    this.host.dataset.scene = !(this.floor instanceof Airfield) ? "plates" : this.floor.complete ? "whole" : "coming";
    this.floor.quiet = this.calm ? 0.42 : 0.9;
    if (this.floor instanceof Airfield && this.scene.fog instanceof FogExp2) this.scene.fog.density = 0.0021 / this.floor.wide;
    this.scene.add(this.floor.group);
    aim(this.top, [x, min[1] + height * 0.3, 0], { x: 0.12, y: 1, z: 0.1 }, big * 0.62);
    this.touchShadows();
    this.rake.position.set(x - big, big * 0.42, -big * 0.8);
    this.rake.target.position.set(x, 0, 0);
    const shape = outline(model, this.painter);
    if (this.floor instanceof Floor) this.floor.shadow(shape.image, shape.mid, shape.scale);
    else { this.bare(); this.place(); }
    // Standing, its height is what a tape measure would say.
    let tall = model.tank ? max[1] - s.y : height;
    // The box of a tank leaves its aerials out; its corners do not.
    if (up && !model.tank) { tall = 0; for (const q of model.sets) if (q.role !== "stores") { const P = places(q, this.wheels), c = Math.cos(s.tilt), n = Math.sin(s.tilt); for (let i = 0; i < P.count; i += 3) tall = Math.max(tall, (P.getY(i) - s.y) * c - (P.getX(i) - s.x) * n); } }
    this.on.facts({ length, span, height: tall, tank: !!model.tank }, shape);
  }

  /** Turn the horizon, the light and the way the camera keeps upright. */
  private lean(tilt: number) {
    const up = new Vector3(-Math.sin(tilt), Math.cos(tilt), 0);
    this.camera.up.copy(up);
    // The controls take this from the camera only once, when they are made.
    const o = this.orbit as unknown as { _quat: Quaternion; _quatInverse: Quaternion };
    o._quat.setFromUnitVectors(up, new Vector3(0, 1, 0));
    o._quatInverse.copy(o._quat).invert();
    this.scene.environmentRotation.copy(new Euler(0, 0, tilt));
    this.scene.backgroundRotation.copy(new Euler(0, 0, tilt));
    this.sky.lean = tilt;
  }

  /** The sharpest shadow picture covers the aircraft and what stands beside it; the wider ones around it follow from that. */
  private sunlight(x: number, y: number, big: number) {
    if (!this.sun) return;
    const s = this.sun.clone().applyAxisAngle(new Vector3(0, 0, 1), this.stands.kind === "none" ? 0 : this.stands.tilt);
    aim(this.key, [x, y, 0], s, Math.max(16, big * 0.62 + 2.5));
    this.touchShadows();
  }

  /** Put jacks under an aircraft that cannot stand by itself, and under a tail that hangs in the air. */
  private support() {
    const f = this.floor, m = this.model;
    if (!(f instanceof Airfield) || !m) return;
    const long = m.max[0] - m.min[0], wide = m.max[2] - m.min[2], mid = (m.min[0] + m.max[0]) / 2, { kind, x: axle } = this.stands;
    const under = (x: number, z: number) => {
      this.ray.set(new Vector3(x, m.min[1] - 1, z), new Vector3(0, 1, 0));
      this.ray.firstHitOnly = true;
      const hits = this.ray.intersectObjects(this.pieces.filter((p) => p.visible && p.canvas && p.set.role !== "stores" && p.mesh.geometry.boundsTree).map((p) => p.mesh), false);
      return hits[0]?.point ?? null;
    };
    // The first place in each row that has metal above it.
    const find = (spots: [number, number][]) => { for (const [x, z] of spots) { const p = under(mid + long * x, z * wide); if (p) return p; } return null; };
    let points: (Vector3 | null)[];
    if (kind === "wheels") points = [];
    else if (kind === "axle") {
      points = axle > mid - long * 0.1 ? [find([[-0.36, 0], [-0.32, 0], [-0.28, 0], [-0.24, 0]])] : [find([[0.3, 0], [0.26, 0], [0.2, 0]])];
    } else {
      const wing = (s: number) => find([-0.02, -0.06, 0.03, -0.1, -0.15, 0.08].flatMap((x) => [0.15, 0.12, 0.19, 0.09].map((z) => [x, z * s] as [number, number])));
      points = [find([[0.27, 0], [0.23, 0], [0.31, 0], [0.18, 0]]), wing(1), wing(-1)];
    }
    f.hold(points.filter((p) => p !== null));
    this.touchShadows();
  }

  /** Move the light in the ground towards where loading is. */
  private light_() {
    const w = this.wave;
    if (!(this.floor instanceof Floor) || w.at >= 1.2 || w.goal <= w.at) return;
    w.at = Math.min(w.goal, w.at + 0.022);
    this.floor.level = w.at;
    this.needsDraw = true;
  }

  // ---- parts -----------------------------------------------------------------------------------------------------

  private report() {
    this.on.parts(this.pieces.filter((p) => p.canvas || p.make).sort((a, b) => b.set.area - a.set.area)
      .map((p) => ({ key: p.set.key, texture: p.set.texture, role: p.set.role, size: p.stockSize, visible: p.visible, unlocked: p.unlocked })));
  }
  setPart(key: string, change: { visible?: boolean; unlocked?: boolean }) {
    const p = this.pieces.find((x) => x.set.key === key);
    if (!p) return;
    Object.assign(p, change);
    if (change.unlocked) p.visible = true;
    this.applyParts(p);
    this.report();
  }
  showFlat(key: string) { const p = this.pieces.find((q) => q.set.key === key); if (p?.make) { p.make(); this.dirty.add(key); } this.flatKey = key; this.flatView = { x: 0.5, y: 0.5, zoom: 1 }; this.needsDraw = true; }
  get flatPart() { return this.flatKey; }
  /** Textures a new coat, decal or stroke applies to. */
  unlocked() { return this.pieces.filter((p) => (p.canvas || p.make) && p.unlocked && !!p.inside === this.sitting && !(p.inside && (p.set.pane || p.set.shared))).map((p) => p.set.key); }

  // ---- layers ----------------------------------------------------------------------------------------------------

  /** The names by which layers know a part: its own, and that of the cockpit walls in the same texture. */
  private keys(p: Piece) { const e = p.canvas?.extra; return e ? [p.set.key, e.key] : [p.set.key]; }

  setLayers(next: Layer[]) {
    const was = this.layers;
    if (was === next) return;
    this.layers = next;
    const changed = [...next.filter((l, i) => was[i] !== l), ...was.filter((l, i) => next[i] !== l)];
    for (const p of this.pieces) if ((p.canvas || p.make) && changed.some((l) => this.keys(p).some((k) => (l.kind === "paint" ? l.strokes.some((s) => s.sets.includes(k)) : l.sets.includes(k))))) this.dirty.add(p.set.key);
    this.needsDraw = true;
  }

  private image(name: string): Texture | null {
    const t = this.images.get(name);
    if (t === "loading") return null;
    if (t) return t;
    this.images.set(name, "loading");
    void bytes("image", { name }).then(async (b) => {
      const bmp = await createImageBitmap(new Blob([b]), { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" });
      const tex = new Texture(bmp);
      tex.colorSpace = NoColorSpace;
      tex.flipY = false;
      tex.generateMipmaps = true;
      tex.minFilter = LinearMipmapLinearFilter;
      tex.magFilter = LinearFilter;
      tex.anisotropy = 8;
      tex.needsUpdate = true;
      this.images.set(name, tex);
      for (const l of this.layers) if (l.kind === "decal" && l.image === name) l.sets.forEach((k) => this.dirty.add(k));
      this.needsDraw = true;
    }).catch((e) => console.warn(name, e));
    return null;
  }

  // ---- picking ---------------------------------------------------------------------------------------------------

  private local(e: { clientX: number; clientY: number }) {
    const r = this.host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  hit(x: number, y: number): Hit | null {
    const { h } = this.size, { solid, flat } = this.panes;
    if (x >= solid && flat) return this.hitFlat(x - solid, y);
    if (!solid) return null;
    this.ray.setFromCamera(new Vector2((x / solid) * 2 - 1, 1 - (y / h) * 2), this.camera);
    if (this.sitting) return this.cast(this.ray.ray.origin.clone(), this.ray.ray.direction.clone());
    this.ray.firstHitOnly = true;
    const found = this.ray.intersectObjects(this.pieces.filter((p) => p.visible && p.canvas && !p.inside && p.mesh.geometry.boundsTree).map((p) => p.mesh), false)[0];
    if (!found) return null;
    const p = this.pieces.find((q) => q.mesh === found.object)!;
    const normal = (found.normal ?? found.face!.normal).clone().normalize();
    // Models are drawn from both sides; painting is on the side you see.
    const n = normal.dot(this.ray.ray.direction) > 0 ? normal.negate() : normal;
    const at = { point: found.point.clone(), normal: n };
    return { set: p.set, ...(p.set.down && this.wheels ? this.folded(p.set, found.face!, found.point, n) : at), uv: found.uv!.clone(), seen: at.point, facing: n.clone() };
  }

  /** Whether a part has nothing at a place of its texture. */
  private hole(p: Piece, uv: Vector2) {
    const n = 256;
    if (!p.alpha) { const map = ((p.mesh.material as Material).userData as { uSkin: { value: Texture } }).uSkin.value, t = this.painter.resample(map, n), px = new Uint8Array(n * n * 4); this.renderer.readRenderTargetPixels(t, 0, 0, n, n, px); t.dispose(); p.alpha = px.filter((_, i) => i % 4 === 3); }
    const at = (v: number) => Math.min(n - 1, Math.floor((((v % 1) + 1) % 1) * n));
    return p.alpha[at(uv.y) * n + at(uv.x)] < 110;
  }
  /** What a look from a place in the cockpit meets. The glass over a gauge belongs to the gauge. */
  private cast(from: Vector3, way: Vector3): Hit | null {
    this.ray.set(from, way);
    const all = this.pieces.filter((p) => p.inside && p.visible && p.set.texture && p.set.geometry.boundsTree);
    this.ray.firstHitOnly = true;
    const walls = this.shell.filter((s) => s.wall && s.like.visible && s.like.canvas?.extra === s.set);
    const found = this.ray.intersectObjects(all.filter((p) => !p.set.cutout).map((p) => p.mesh), false);
    // Through a hole in a cut-out texture one sees, and reaches, what is behind it.
    this.ray.firstHitOnly = false;
    for (const p of all) if (p.set.cutout) { const f = this.ray.intersectObject(p.mesh, false).sort((a, b) => a.distance - b.distance).find((q) => !this.hole(p, q.uv!)); if (f) found.push(f); }
    // The skin of the aircraft is a wall where it faces the pilot; its back is only what the outside looks like from behind.
    for (const s of walls) { const f = this.ray.intersectObject(s.wall!, false).sort((a, b) => a.distance - b.distance).find((q) => (q.normal ?? q.face!.normal).dot(way) < 0); if (f) found.push(f); }
    found.sort((a, b) => a.distance - b.distance);
    const piece = (i: number) => this.pieces.find((q) => q.mesh === found[i].object) ?? walls.find((s) => s.wall === found[i].object)!;
    if (!found.length) return null;
    const first = piece(0).set.pane && found[1] && !piece(1).set.pane && found[1].distance - found[0].distance < 0.05 ? 1 : 0, f = found[first], n = (f.normal ?? f.face!.normal).clone().normalize();
    if (n.dot(way) > 0) n.negate();
    return { set: piece(first).set, point: f.point.clone(), normal: n, uv: f.uv!.clone(), seen: f.point, facing: n.clone() };
  }

  /** The same spot of the same triangle with the wheels folded. */
  private folded(set: PartSet, f: { a: number; b: number; c: number }, point: Vector3, normal: Vector3) {
    const corner = (A: { getX(i: number): number; getY(i: number): number; getZ(i: number): number }) => [f.a, f.b, f.c].map((i) => new Vector3(A.getX(i), A.getY(i), A.getZ(i))) as [Vector3, Vector3, Vector3];
    const now = corner(set.down!.position), was = corner(set.geometry.getAttribute("position")), k = Triangle.getBarycoord(point, ...now, new Vector3());
    if (!k) return { point: point.clone(), normal };
    const n = Triangle.getNormal(...was, new Vector3());
    return { point: was[0].multiplyScalar(k.x).addScaledVector(was[1], k.y).addScaledVector(was[2], k.z), normal: Triangle.getNormal(...now, new Vector3()).dot(normal) < 0 ? n.negate() : n };
  }

  /** Its triangles where they lie in the texture, for finding them there. */
  private laidOut(p: Piece) {
    if (p.flat) return p.flat;
    const src = p.set.paint ?? p.set.geometry, uvs = src.getAttribute("uv"), pos = new Float32Array(uvs.count * 3);
    for (let i = 0; i < uvs.count; i++) { pos[i * 3] = uvs.getX(i); pos[i * 3 + 1] = uvs.getY(i); }
    const g = new BufferGeometry().setAttribute("position", new BufferAttribute(pos, 3)).setIndex(src.index);
    g.boundsTree = new MeshBVH(g, { indirect: true });
    p.flat = new Mesh(g, new MeshBasicMaterial({ side: DoubleSide }));
    p.flat.updateMatrixWorld();
    return p.flat;
  }

  /**
   * In how many other places the pilot sees the same spot of a pane's texture. The inner and the outer face of one sheet of glass are one
   * place, and what is behind the headrest is none.
   */
  private echoes(h: Hit): number {
    const p = this.pieces.find((q) => q.set === h.set)!, src = p.set.paint ?? p.set.geometry, P = src.getAttribute("position"), at = new Vector3(), places: Vector3[] = [h.point];
    this.ray.set(new Vector3(((h.uv.x % 1) + 1) % 1, ((h.uv.y % 1) + 1) % 1, 1), new Vector3(0, 0, -1));
    this.ray.firstHitOnly = false;
    for (const f of this.ray.intersectObject(this.laidOut(p), false)) {
      const { a, b, c } = f.face!, F = p.flat!.geometry.getAttribute("position"), corner = (A: typeof P, i: number) => new Vector3(A.getX(i), A.getY(i), A.getZ(i)), k = Triangle.getBarycoord(f.point, corner(F as typeof P, a), corner(F as typeof P, b), corner(F as typeof P, c), new Vector3());
      if (!k) continue;
      at.copy(corner(P, a)).multiplyScalar(k.x).addScaledVector(corner(P, b), k.y).addScaledVector(corner(P, c), k.z);
      if (places.every((q) => q.distanceTo(at) > 0.07)) places.push(at.clone());
    }
    const eye = this.seat?.at;
    return places.slice(1).filter((q) => {
      if (!eye) return true;
      const way = q.clone().sub(eye), far = way.length(), yaw = Math.abs(Math.atan2(way.z, way.x));
      if (yaw > 2.2) return false;
      this.ray.set(eye, way.divideScalar(far));
      this.ray.firstHitOnly = true;
      const first = this.ray.intersectObjects(this.pieces.filter((x) => x.inside && x.visible && x.set.texture && !x.set.pane && x.set.geometry.boundsTree).map((x) => x.mesh), false)[0];
      return !first || first.distance > far - 0.05;
    }).length;
  }

  /** The point on the aircraft that a place on the flat texture belongs to. */
  private hitFlat(x: number, y: number): Hit | null {
    const p = this.pieces.find((q) => q.set.key === this.flatKey);
    if (!p?.canvas) return null;
    const uv = this.flatPoint(x, y);
    this.ray.set(new Vector3(uv.x, uv.y, 1), new Vector3(0, 0, -1));
    this.ray.firstHitOnly = true;
    const f = this.ray.intersectObject(this.laidOut(p), false)[0];
    if (!f?.face) return null;
    const { a, b, c } = f.face, src = p.set.paint ?? p.set.geometry, U = src.getAttribute("uv"), P = src.getAttribute("position"), N = src.getAttribute("normal");
    const [ax, ay, bx, by, cx, cy] = [U.getX(a), U.getY(a), U.getX(b), U.getY(b), U.getX(c), U.getY(c)];
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(d) < 1e-14) return null;
    const wa = ((by - cy) * (uv.x - cx) + (cx - bx) * (uv.y - cy)) / d, wb = ((cy - ay) * (uv.x - cx) + (ax - cx) * (uv.y - cy)) / d, wc = 1 - wa - wb;
    const mix = (A: typeof P) => new Vector3(A.getX(a) * wa + A.getX(b) * wb + A.getX(c) * wc, A.getY(a) * wa + A.getY(b) * wb + A.getY(c) * wc, A.getZ(a) * wa + A.getZ(b) * wb + A.getZ(c) * wc);
    { const point = mix(P), normal = mix(N).normalize(); return { set: p.set, point, normal, uv, seen: point, facing: normal }; }
  }

  private get flatScale() { const { h } = this.size; return Math.min(this.panes.flat, h) * 0.94 * this.flatView.zoom; }
  private flatPoint(x: number, y: number) {
    const s = this.flatScale;
    return new Vector2((x - this.panes.flat / 2) / s + this.flatView.x, (y - this.size.h / 2) / s + this.flatView.y);
  }

  /** Whether the texture under a point is also used somewhere else on the aircraft. */
  private isShared(h: Hit) {
    if (h.set.pane) return this.echoes(h) > 0;
    // On a wall that wears the skin: nobody has counted those, and hardly any is used twice.
    const p = this.pieces.find((q) => q.set === h.set);
    if (!p) return false;
    p.usage ??= this.painter.usage(p.set, 1024);
    return p.usage.count(h.uv.x, h.uv.y) > 1;
  }

  // ---- input -----------------------------------------------------------------------------------------------------

  private noMenu = (e: MouseEvent) => {
    e.preventDefault();
    const d = this.rightDown, { x, y } = this.local(e);
    this.rightDown = null;
    // Turning the aircraft ends with the same button coming up.
    if (!d || Math.hypot(x - d.x, y - d.y) > 5 || !(e.target instanceof Element) || !this.host.contains(e.target)) return;
    const h = this.hit(x, y), l = h && this.decalAt(h);
    if (l) { this.on.select(l.id); this.on.menu(l.id, e.clientX, e.clientY); }
  };
  private leave = () => { this.cursor.style.display = "none"; };

  private wheel = (e: WheelEvent) => {
    this.glide = null;
    const { x, y } = this.local(e);
    if (e.altKey && (this.tool === "brush" || this.tool === "eraser")) {
      e.preventDefault(); e.stopPropagation();
      this.on.radius(Math.min(3, Math.max(0.005, this.brush.radius * Math.exp(-e.deltaY / 900))));
      return;
    }
    if (x < this.panes.solid || !this.panes.flat) {
      if (this.sitting) { e.preventDefault(); e.stopPropagation(); this.seat!.zoom(e.deltaY); this.needsDraw = true; }
      return;
    }
    e.preventDefault(); e.stopPropagation();
    const before = this.flatPoint(x - this.panes.solid, y);
    this.flatView.zoom = Math.min(40, Math.max(0.5, this.flatView.zoom * Math.exp(-e.deltaY / 500)));
    const after = this.flatPoint(x - this.panes.solid, y);
    this.flatView.x += before.x - after.x;
    this.flatView.y += before.y - after.y;
    this.needsDraw = true;
  };

  private down = (e: PointerEvent) => {
    if (!(e.target instanceof Element) || !this.host.contains(e.target)) return;
    this.glide = null;
    const { x, y } = this.local(e);
    const take = () => { e.stopPropagation(); e.preventDefault(); this.host.setPointerCapture(e.pointerId); this.renderer.domElement.focus({ preventScroll: true }); };
    const inFlat = this.panes.flat > 0 && x >= this.panes.solid;
    if (e.button === 2) this.rightDown = { x, y };
    const look = (lean: boolean) => { take(); this.looking = { x, y, lean }; };

    const grip = (e.target as SVGElement).dataset?.grip;
    if (grip !== undefined && this.selected && e.button === 0) {
      const l = this.decal(this.selected);
      if (l) { take(); this.drag = { kind: grip === "4" ? "rotate" : "scale", id: l.id, start: l, x, y }; return; }
    }
    if (e.button !== 0 && this.sitting && !inFlat) return look(e.button === 1);
    if (e.button !== 0) { if (inFlat) { take(); this.drag = { kind: "pan", start: null, x, y }; } return; }

    const h = this.hit(x, y);
    if (this.tool === "brush" || this.tool === "eraser") {
      if (!h) { if (inFlat) { take(); this.drag = { kind: "pan", start: null, x, y }; } return; }
      if (this.tool === "eraser") {
        const from = this.erasable(h);
        if (from === "nothing") { take(); return; }
        if (from) { take(); this.rubOut(from, h); return; }
      }
      const sets = this.sitting ? this.near(h.point, this.brush.radius, h.set) : this.unlocked();
      if (!sets.length) return;
      take();
      this.painter.endLive();
      this.pen = { x, y };
      const from = e.shiftKey ? this.lastSpot : null;
      this.live = { layer: this.on.layer(), stroke: { color: this.brush.color, radius: this.brush.radius, hardness: this.brush.hardness, opacity: this.brush.opacity, spray: this.brush.spray, erase: this.tool === "eraser", mirror: this.brush.mirror, points: [...v3(h.point), ...v3(h.normal)], sets } };
      // Shift draws a straight line, as seen from here, from where the last stroke ended.
      if (from) { const n = Math.ceil(Math.hypot(x - from.x, y - from.y) / 4), start = this.hit(from.x, from.y); if (start) { this.live.stroke.points = [...v3(start.point), ...v3(start.normal)]; for (let i = 1; i <= n; i++) { const q = this.hit(from.x + ((x - from.x) * i) / n, from.y + ((y - from.y) * i) / n); if (q) this.extend(q); } } }
      this.lastSpot = { x, y };
      sets.forEach((k) => this.dirty.add(k));
      this.needsDraw = true;
      return;
    }
    if (this.tool === "picker") {
      if (!h) return;
      take();
      const p = (this.pieces.find((q) => q.set === h.set) ?? this.shell.find((s) => s.set === h.set)?.like)!;
      if (p.make) { p.make(); this.dirty.add(p.set.key); this.composeDirty(); }
      this.on.color(this.painter.colorAt(p.canvas!, h.uv.x, h.uv.y));
      return;
    }
    // Move: the topmost decal under the pointer, or turn the aircraft.
    const l = h && this.decalAt(h);
    if (l) {
      take();
      this.on.select(l.id);
      this.selected = l.id;
      this.drag = { kind: "decal", id: l.id, start: l, x, y, grab: h.point.clone().sub(new Vector3(...l.position)) };
    } else if (inFlat) {
      take();
      this.drag = { kind: "pan", start: null, x, y };
    } else {
      if (!h || this.sitting) this.on.select(null);
      if (this.sitting) look(false);
    }
  };

  /** What the eraser works on: the layer that is selected, or else the picture under it, or else the painting on top. */
  private erasable(h: Hit): Decal | Coat | "nothing" | null {
    const chosen = this.layers.find((l) => l.id === this.selected);
    if (chosen?.kind === "paint" && !chosen.locked) return null;
    if (chosen && chosen.kind !== "paint") return chosen.locked || !chosen.visible ? "nothing" : chosen;
    const under = this.decalAt(h);
    if (under) { this.on.select(under.id); return under; }
    return this.layers.some((l) => l.kind === "paint" && !l.locked) ? null : "nothing";
  }
  /** Start taking something out of a picture or a coat. */
  private rubOut(l: Decal | Coat, h: Hit) {
    this.painter.endLive();
    const b = this.brush, at = this.onLayer(l, h);
    this.live = { layer: l.id, stroke: { color: "#000000", radius: l.kind === "decal" ? b.radius / l.width : b.radius, hardness: b.hardness, opacity: b.opacity, spray: b.spray, erase: true, mirror: l.kind === "coat" && b.mirror, points: at, sets: l.sets } };
    this.rubbing = l;
    l.sets.forEach((k) => this.dirty.add(k));
    this.needsDraw = true;
  }
  private rubbing: Decal | Coat | null = null;
  /** A place on the aircraft as the layer counts: a picture in its own plane, in widths from its middle. */
  private onLayer(l: Decal | Coat, h: Hit): number[] {
    if (l.kind === "coat") return [...v3(h.point), ...v3(h.normal)];
    const c = new Vector3(...l.position), p = h.point.clone();
    if (l.mirror && Math.abs(p.z + c.z) < Math.abs(p.z - c.z)) p.z *= -1;
    const n = new Vector3(...l.normal).normalize(), up = new Vector3(...l.up), d = p.sub(c);
    up.addScaledVector(n, -up.dot(n)).normalize();
    return [(d.dot(new Vector3().crossVectors(up, n)) / l.width) * (l.flip ? -1 : 1), (d.dot(up) / l.width) * (l.tip ? -1 : 1), 0, 0, 0, 1];
  }

  private move = (e: PointerEvent) => {
    const { x, y } = this.local(e);
    if (this.looking) {
      const l = this.looking, s = this.seat!;
      if (l.lean) s.shift(x - l.x, y - l.y, this.size.h); else s.turn(x - l.x, y - l.y, this.size.h);
      l.x = x; l.y = y;
      this.needsDraw = true;
      return;
    }
    if (this.live) {
      const events = e.getCoalescedEvents?.() ?? [];
      for (const c of events.length ? events : [e]) {
        const to = this.local(c), gap = Math.hypot(to.x - this.pen.x, to.y - this.pen.y), pull = gap > this.brush.steady ? (gap - this.brush.steady) / gap : 0;
        this.pen = { x: this.pen.x + (to.x - this.pen.x) * pull, y: this.pen.y + (to.y - this.pen.y) * pull };
        this.lastSpot = this.pen;
        const h = this.hit(this.pen.x, this.pen.y);
        if (h) this.extend(h);
      }
      this.needsDraw = true;
    }
    if (this.drag) this.dragging(x, y, e);
    this.showCursor(x, y, e.target instanceof Node && this.host.contains(e.target));
  };

  private extend(h: Hit) {
    const s = this.live!.stroke, n = s.points.length;
    if (this.rubbing) {
      const q = this.onLayer(this.rubbing, h), far = Math.hypot(q[0] - s.points[n - 6], q[1] - s.points[n - 5], q[2] - s.points[n - 4]);
      if (far < s.radius * 0.12) return;
      s.points.push(...q);
      s.sets.forEach((k) => this.dirty.add(k));
      return;
    }
    if (this.sitting) for (const k of this.near(h.point, s.radius, h.set)) if (!s.sets.includes(k)) s.sets.push(k);
    const last = new Vector3(s.points[n - 6], s.points[n - 5], s.points[n - 4]);
    const gap = last.distanceTo(h.point);
    if (gap < s.radius * 0.12) return;
    // The pointer crossed onto another part (a wingtip to the tail behind it): start a new dab instead of a line through the air.
    if (gap > Math.max(s.radius * 6, this.sitting ? 0.12 : 0.6)) { this.commit(true, h); return; }
    s.points.push(...v3(h.point), ...v3(h.normal));
    s.sets.forEach((k) => this.dirty.add(k));
  }

  private commit(again = false, h?: Hit) {
    const l = this.live;
    if (!l) return;
    this.live = null;
    this.rubbing = null;
    this.painter.endLive();
    this.on.stroke(l.layer, { ...l.stroke, points: l.stroke.points.map((v) => Math.round(v * 1e4) / 1e4) });
    if (again && h) this.live = { layer: l.layer, stroke: { ...l.stroke, points: [...v3(h.point), ...v3(h.normal)] } };
    l.stroke.sets.forEach((k) => this.dirty.add(k));
    this.needsDraw = true;
  }

  private dragging(x: number, y: number, e: PointerEvent) {
    const d = this.drag!;
    if (d.kind === "pan") {
      this.flatView.x -= (x - d.x) / this.flatScale;
      this.flatView.y -= (y - d.y) / this.flatScale;
      d.x = x; d.y = y;
      this.needsDraw = true;
      return;
    }
    const s = d.start!;
    if (d.kind === "decal") {
      const h = this.hit(x, y);
      if (!h) return;
      const up = new Vector3(...s.up), flipped = s.normal[2] * h.normal.z < 0 && Math.abs(h.normal.z) > 0.5;
      const move: Partial<Decal> = { position: v3(h.point.clone().sub(flipped ? new Vector3() : d.grab!.clone().projectOnPlane(h.normal))), normal: v3(h.normal), up: v3(up.addScaledVector(h.normal, -up.dot(h.normal)).normalize()) };
      if (Number.isNaN(move.up![0])) return;
      // In the cockpit a picture is on one thing at a time: on the glass, or on the panel behind it.
      if (h.set.key.startsWith("in:")) move.sets = [h.set.key];
      this.on.moveDecal(s.id, move, false);
      this.on.shared(this.isShared(h));
      return;
    }
    const c = this.toScreen(new Vector3(...s.position));
    if (d.kind === "scale") {
      const k = Math.hypot(x - c.x, y - c.y) / Math.max(4, Math.hypot(d.x - c.x, d.y - c.y));
      this.on.moveDecal(s.id, { width: Math.min(30, Math.max(0.02, s.width * k)) }, false);
    } else {
      let a = Math.atan2(y - c.y, x - c.x) - Math.atan2(d.y - c.y, d.x - c.x);
      if (e.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
      const n = new Vector3(...s.normal);
      const towards = n.dot(this.camera.position.clone().sub(new Vector3(...s.position))) >= 0 ? -1 : 1;
      this.on.moveDecal(s.id, { up: v3(new Vector3(...s.up).applyAxisAngle(n, a * towards)) }, false);
    }
  }

  private up = () => {
    this.looking = null;
    if (this.live) this.commit();
    if (this.drag) {
      const d = this.drag;
      this.drag = null;
      if (d.id) this.on.moveDecal(d.id, {}, true);
    }
  };

  // ---- decals ----------------------------------------------------------------------------------------------------

  private decal(id: string) { const l = this.layers.find((q) => q.id === id); return l?.kind === "decal" ? l : null; }

  private decalAt(h: Hit) {
    for (const l of [...this.layers].reverse()) {
      if (l.kind !== "decal" || !l.visible || l.locked || !l.sets.includes(h.set.key)) continue;
      const n = new Vector3(...l.normal).normalize(), up = new Vector3(...l.up).normalize(), right = new Vector3().crossVectors(up, n);
      const d = h.point.clone().sub(new Vector3(...l.position)), half = l.width / 2;
      if (Math.abs(d.dot(right)) <= half && Math.abs(d.dot(up)) <= half * l.aspect && Math.abs(d.dot(n)) <= half * Math.max(1, l.aspect) && h.normal.dot(n) > 0.05) return l;
    }
    return null;
  }

  private spotOf(q: Hit, up: Vector3) {
    const u = up.clone().addScaledVector(q.normal, -up.dot(q.normal)).normalize();
    this.on.shared(this.isShared(q));
    return { position: v3(q.point), normal: v3(q.normal), up: v3(u), set: q.set.key, inside: !!this.sitting && q.set.key.startsWith("in:") };
  }

  /** Where a new decal goes: the middle of the view, upright as seen from here. */
  placement(at?: { clientX: number; clientY: number }) {
    const { h } = this.size, { solid, flat } = this.panes;
    const p = at ? this.local(at) : { x: solid ? solid / 2 : flat / 2, y: h / 2 };
    // Look around the middle if it misses the aircraft.
    for (let r = 0; r < 12; r++) for (let a = 0; a < 8; a++) {
      const q = this.hit(p.x + Math.cos(a * 0.785) * r * 28, p.y + Math.sin(a * 0.785) * r * 28);
      if (!q) continue;
      return this.spotOf(q, new Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion));
    }
    return null;
  }

  private toScreen(v: Vector3) {
    const p = v.clone().project(this.camera);
    return { x: ((p.x + 1) / 2) * Math.max(1, this.panes.solid), y: ((1 - p.y) / 2) * this.size.h, front: p.z < 1 };
  }

  private showCursor(x: number, y: number, over: boolean) {
    const paints = (this.tool === "brush" || this.tool === "eraser") && over;
    const h = paints ? this.hit(x, y) : null;
    if (!h) { this.cursor.style.display = "none"; return; }
    let r = 0;
    if (x < this.panes.solid) {
      const dist = this.camera.position.distanceTo(h.seen);
      r = (this.brush.radius / dist / Math.tan((this.camera.fov * Math.PI) / 360)) * (this.size.h / 2);
    } else r = (this.brush.radius / Math.sqrt(h.set.area)) * this.flatScale;
    // Tilted with the surface, so its shape says how the paint will land.
    const view = this.camera.position.clone().sub(h.seen).normalize();
    const n = x < this.panes.solid ? h.facing.clone().applyQuaternion(this.camera.quaternion.clone().invert()) : new Vector3(0, 0, 1);
    const squash = x < this.panes.solid ? Math.max(0.15, Math.abs(h.facing.dot(view))) : 1;
    const c = this.cursor;
    c.style.display = "";
    c.setAttribute("cx", String(x)); c.setAttribute("cy", String(y));
    c.setAttribute("rx", String(Math.max(2, r * squash))); c.setAttribute("ry", String(Math.max(2, r)));
    c.setAttribute("transform", `rotate(${(Math.atan2(-n.y, n.x) * 180) / Math.PI} ${x} ${y})`);
    this.on.shared(this.isShared(h));
  }

  private overlay() {
    const l = this.selected && this.tool === "move" && this.panes.solid ? this.decal(this.selected) : null;
    const n = l && new Vector3(...l.normal).normalize();
    const show = !!l && l.visible && !l.locked && isInside(l.sets) === this.sitting && n!.dot(this.camera.position.clone().sub(new Vector3(...l.position))) > 0;
    for (const e of [this.box, this.stem, ...this.grips]) e.style.display = show ? "" : "none";
    if (!show) return;
    const up = new Vector3(...l!.up).normalize(), right = new Vector3().crossVectors(up, n!), c = new Vector3(...l!.position), w = l!.width / 2, h = w * l!.aspect;
    const at = (a: number, b: number) => this.toScreen(c.clone().addScaledVector(right, a * w).addScaledVector(up, b * h));
    const q = [at(-1, 1), at(1, 1), at(1, -1), at(-1, -1)];
    this.box.setAttribute("points", q.map((p) => `${p.x},${p.y}`).join(" "));
    q.forEach((p, i) => { this.grips[i].setAttribute("cx", String(p.x)); this.grips[i].setAttribute("cy", String(p.y)); });
    const top = at(0, 1), mid = at(0, 0), len = Math.hypot(top.x - mid.x, top.y - mid.y) || 1;
    const t = { x: top.x + ((top.x - mid.x) / len) * 26, y: top.y + ((top.y - mid.y) / len) * 26 };
    for (const [k, v] of Object.entries({ x1: top.x, y1: top.y, x2: t.x, y2: t.y })) this.stem.setAttribute(k, String(v));
    this.grips[4].setAttribute("cx", String(t.x)); this.grips[4].setAttribute("cy", String(t.y));
  }

  // ---- drawing ---------------------------------------------------------------------------------------------------

  private wires = new Map<string, LineSegments>();
  private drawFlat() {
    const p = this.pieces.find((q) => q.set.key === this.flatKey);
    this.flatScene.clear();
    if (!p?.canvas) return;
    const { flat } = this.panes, { h } = this.size, s = this.flatScale;
    const cam = this.flatCamera;
    cam.left = this.flatView.x - flat / 2 / s; cam.right = this.flatView.x + flat / 2 / s;
    cam.top = this.flatView.y - h / 2 / s; cam.bottom = this.flatView.y + h / 2 / s;
    cam.updateProjectionMatrix();
    // The texture already holds screen colours, so it is shown as it is.
    const sheet = (this.sheet ??= new Mesh(new PlaneGeometry(1, 1), new ShaderMaterial({
      side: DoubleSide, uniforms: { t: { value: null }, ground: { value: null }, tank: { value: false } },
      vertexShader: "varying vec2 u; void main() { u = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
      fragmentShader: `uniform sampler2D t; uniform sampler2D ground; uniform bool tank; varying vec2 u; ${TANK}
        void main() { vec4 c = texture2D(t, u); if (tank) { vec4 g = texture2D(ground, u); c.rgb = toScreen(toLight(min(c.rgb + g.rgb * (1. - c.a), 1.)) * g.a); } gl_FragColor = vec4(c.rgb, 1.); }`,
    })));
    // The plane's own v runs up; the texture's runs down.
    sheet.position.set(0.5, 0.5, 0); sheet.scale.set(1, 1, 1);
    const shown = (sheet.material as ShaderMaterial).uniforms, ground = this.painter.ground(p.canvas);
    shown.t.value = p.canvas.out.texture; shown.ground.value = ground; shown.tank.value = !!ground;
    this.flatScene.add(sheet);
    let wire = this.wires.get(p.set.key);
    if (!wire || wire.userData.set !== p.set) {
      const U = p.set.geometry.getAttribute("uv"), I = p.set.geometry.index!.array, seen = new Map<string, [number, number, number]>();
      // Only edges used by one triangle: the outline of each panel, not the mesh.
      const name = (i: number) => `${Math.round(U.getX(i) * 8192)},${Math.round(U.getY(i) * 8192)}`;
      for (let i = 0; i < I.length; i += 3) for (let k = 0; k < 3; k++) {
        const a = I[i + k], b = I[i + ((k + 1) % 3)], na = name(a), nb = name(b), key = na < nb ? `${na} ${nb}` : `${nb} ${na}`, e = seen.get(key);
        if (e) e[2]++; else seen.set(key, [a, b, 1]);
      }
      const pts: number[] = [];
      seen.forEach(([a, b, c]) => { if (c === 1) pts.push(U.getX(a), U.getY(a), 0, U.getX(b), U.getY(b), 0); });
      wire = new LineSegments(new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(pts), 3)), new LineBasicMaterial({ color: "#a9bcc8", transparent: true, opacity: 0.28, toneMapped: false }));
      wire.userData.set = p.set;
      this.wires.set(p.set.key, wire);
    }
    this.flatScene.add(wire);
  }
  private sheet: Mesh | null = null;

  private composeDirty() {
    for (const p of this.pieces) if (this.dirty.has(p.set.key) || (p.canvas?.extra && this.dirty.has(p.canvas.extra.key))) {
      if (p.make && (touches(this.layers, p.set.key) || this.live?.stroke.sets.includes(p.set.key))) p.make();
      if (!p.canvas) continue;
      this.painter.compose(p.canvas, this.layers, this.live);
      const u = (p.mesh.material as Material).userData as { uPacked?: { value: Texture | null } };
      if (u.uPacked) u.uPacked.value = p.canvas.finished?.texture ?? p.canvas.surface;
    }
    this.dirty.clear();
  }

  /** One pass of the picture of the aircraft and what is around it, `w` by `h` pixels. */
  private expose(w: number, h: number, pass: number, part?: number, film = this.film) {
    const cam = this.camera, game = this.setting === "game", m = this.model, sitting = this.sitting, big = m ? Math.max(m.max[0] - m.min[0], m.max[2] - m.min[2]) : 16;
    cam.layers.enableAll();
    cam.updateMatrixWorld();
    if (!pass && film === this.film && this.floor instanceof Airfield) this.floor.mirror(this.renderer, this.scene, cam);
    film.take(this.renderer, {
      scene: this.scene, camera: cam, width: w, height: h, near: cam.near, far: cam.far, look: sitting ? { ...LOOK[this.setting], reach: 0.5 } : LOOK[this.setting], sky: game ? this.sky.mesh : null,
      focus: game && !sitting && this.sky.mesh.visible ? cam.position.distanceTo(this.orbit.target) + Math.max(BEHIND, big * 0.5 + 6) : null,
      quiet: game && this.calm && !sitting ? 0.42 : 1, aircraft: LAYER.aircraft, canopy: game ? this.canopy : null, noise: (n) => { this.key.shadow.radius = this.top.shadow.radius = n; },
    }, pass, part);
  }

  /** Pictures left of a change from one scene to the next. */
  private dissolve = 0;
  /** Shaders and textures of something about to be shown, a few at a time, so that showing it costs one ordinary picture. */
  private warm = async (o: Object3D) => {
    await this.renderer.compileAsync(o, this.camera, this.scene);
    const all = new Set<Texture>();
    o.traverse((m) => { for (const u of Object.values(((m as Mesh).material as Material | undefined)?.userData?.uniforms ?? {}) as { value: unknown }[]) if (u?.value instanceof Texture) all.add(u.value); });
    let n = 0;
    for (const t of all) { if (this.gone) return; if (t.image) this.renderer.initTexture(t); if (++n % 8 === 0) await new Promise((r) => setTimeout(r)); }
  };
  private rehearse = async (hidden: Object3D) => {
    const film = new Film(), all: Object3D[] = [], AT_ONCE = 48;
    hidden.traverse((o) => { if ((o as Mesh).isMesh) all.push(o); });
    this.settle(hidden);
    const draw = () => { this.touchShadows(); this.expose(64, 64, 0, undefined, film); };
    const was = all.map((o) => [o.visible, o.frustumCulled] as const);
    for (let i = 0; i < all.length; i += AT_ONCE) {
      if (this.gone || !hidden.parent?.parent) break;
      // Also what is behind the camera now, or the first look around would stop instead.
      all.forEach((o, k) => { const now = k >= i && k < i + AT_ONCE; o.visible = was[k][0] && now; if (now) o.frustumCulled = false; });
      hidden.visible = true; draw(); hidden.visible = false;
      all.forEach((o, k) => { o.visible = was[k][0]; o.frustumCulled = was[k][1]; });
      // The shadows just drawn belong to things nobody can see yet.
      this.touchShadows(); this.mirrorDue = this.canopyDue = false;
      await new Promise((r) => setTimeout(r, 8));
    }
    if (!this.gone && hidden.parent?.parent) { hidden.visible = true; draw(); this.lookAround(); hidden.visible = false; }
    film.dispose();
    this.touchShadows(); this.mirrorDue = false;
  };
  /** Share of the full resolution used while the view moves, on a card that cannot keep up. A still picture always gets all of it. */
  private pace = 1;
  private shared = 1;
  private paces = { last: 0, slow: 0, fast: 0 };
  private keepUp(moving: boolean) {
    const now = performance.now(), p = this.paces, ms = now - p.last;
    p.last = now;
    // A single long wait is something loading, not a slow card.
    if (!moving || ms > 250) { p.slow = p.fast = 0; return; }
    if (ms > 27) { p.fast = 0; if (++p.slow > 10 && this.pace > 0.5) { this.pace = Math.max(0.5, this.pace - 0.17); p.slow = 0; } }
    else if (ms < 14) { p.slow = 0; if (++p.fast > 240 && this.pace < 1) { this.pace = Math.min(1, this.pace + 0.17); p.fast = 0; } }
  }

  private tick = () => {
    this.frame = requestAnimationFrame(this.tick);
    if (this.hidden) return;
    if (this.sitting) this.seat!.apply(this.camera);
    else { this.gliding(); this.limit(); this.orbit.update(); }
    this.light_();
    const fresh = this.needsDraw || this.dirty.size > 0;
    // A picture that has not changed gets its next pass, until it has them all.
    if (fresh) this.done = 0; else if (this.done >= PASSES || !this.panes.solid) return;
    this.keepUp(fresh);
    // The first still frame after a movement starts again at full size.
    const share = fresh ? this.pace : 1;
    if (share !== this.shared) { this.shared = share; this.done = 0; }
    this.needsDraw = false;
    this.composeDirty();
    const { h } = this.size, { solid, flat } = this.panes, r = this.renderer, k = r.getPixelRatio();
    if (!this.sun && this.setting === "house") { this.key.position.set(-0.55, 0.75, 0.6).applyQuaternion(this.camera.quaternion).multiplyScalar(20).add(this.orbit.target); this.key.target.position.copy(this.orbit.target); }
    else if (this.setting === "house") { this.key.position.copy(this.sun!); this.key.target.position.set(0, 0, 0); }
    if (this.floor instanceof Airfield) { const { x, y, tilt, kind } = this.stands; this.floor.below(kind === "none" ? this.camera.position.y < this.floor.y + 0.05 : this.camera.position.y < y + Math.tan(tilt) * (this.camera.position.x - x) + 0.05); }
    this.key.target.updateMatrixWorld();
    if (solid && this.name.mesh.visible) this.name.place(solid, h);
    // One scene turns into another by adding to the last picture instead of replacing it.
    const blend = this.dissolve > 0 ? 0.2 : undefined;
    if (solid) this.expose(solid * k * share, h * k * share, this.done, blend);
    r.setScissorTest(true);
    if (solid) { r.setViewport(0, 0, solid, h); r.setScissor(0, 0, solid, h); this.film.print(r); }
    if (flat) { this.drawFlat(); r.setViewport(solid, 0, flat, h); r.setScissor(solid, 0, flat, h); r.render(this.flatScene, this.flatCamera); }
    r.setScissorTest(false);
    if (blend && --this.dissolve >= 0) this.needsDraw = true; else this.done++;
    // Now that the shadows are there, what the aircraft mirrors can be taken; the next picture has it.
    if (this.survey()) this.needsDraw = true;
    this.overlay();
  };

  /** Stop drawing while another screen covers the editor. */
  pause(on: boolean) { this.hidden = on; this.needsDraw = true; }
  /** Something drawn over the view changed. */
  touch() { this.needsDraw = true; if (this.tool !== "brush" && this.tool !== "eraser") this.cursor.style.display = "none"; }
  redraw() { this.pieces.forEach((p) => p.canvas && this.dirty.add(p.set.key)); this.needsDraw = true; }

  // ---- output ----------------------------------------------------------------------------------------------------

  /** A picture of the aircraft from the current camera, without its name or handles. */
  async picture(w: number, h: number): Promise<Uint8Array> {
    if (this.sitting) this.seat!.apply(this.camera);
    this.composeDirty();
    if (this.mirrorDue || this.canopyDue) { this.expose(64, 64, 0); this.survey(); }
    const r = this.renderer, ratio = r.getPixelRatio(), aspect = this.camera.aspect;
    const named = this.name.mesh.visible;
    this.name.mesh.visible = false;
    r.setPixelRatio(1);
    r.setSize(w, h, false);
    r.setViewport(0, 0, w, h);
    this.camera.aspect = w / h;
    this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    for (let i = 0; i < PASSES; i++) this.expose(w, h, i);
    this.film.print(r);
    const blob = await new Promise<Blob | null>((ok) => r.domElement.toBlob(ok, "image/png"));
    this.name.mesh.visible = named;
    r.setPixelRatio(ratio);
    this.camera.aspect = aspect;
    this.resize();
    return new Uint8Array(await blob!.arrayBuffer());
  }

  /** The same of the aircraft from outside, wherever the camera is. */
  async portrait(w: number, h: number) {
    const was = this.sitting;
    this.rise();
    const png = await this.picture(w, h);
    if (was) await this.sit();
    return png;
  }

  /** Textures that have something painted on them, with their stock size. */
  painted() {
    this.composeDirty();
    const names = new Map<string, Sheet>();
    // A tank's grilles may share the hull's texture without wearing camouflage: then there are two things to write.
    for (const p of this.pieces) if (p.canvas && this.keys(p).some((k) => touches(this.layers, k))) { const over = !!p.canvas.under; names.set(p.set.texture + (over ? OVER : ""), { texture: p.set.texture, size: p.stockSize, over }); }
    return [...names.values()];
  }

  /** Surface textures whose finish was changed. */
  finished() {
    const names = new Map<string, Sheet>();
    for (const p of this.pieces) if (p.canvas?.surface && p.set.normal && this.keys(p).some((k) => touches(this.layers, k, true))) names.set(p.set.normal, { texture: p.set.normal, size: p.stockSize, over: false });
    return [...names.values()];
  }

  /** The camouflages that show between the paint of a tank. What its guns and baggage wear is not one. */
  camouflages() { return [...new Set(this.pieces.filter((p) => p.set.army).map((p) => p.set.camo!))]; }

  /** Redraw one texture from its layers at the size asked for, starting from the game's full-size original. */
  async render({ texture, over }: Sheet, size: number, base: Project["base"], surface = false) {
    const sets = this.pieces.filter((p) => p.canvas && (surface ? p.set.normal === texture : p.set.texture === texture && !!p.canvas.under === over));
    const open = (name: string) => (base?.files[name] ? fromSkin(base.skin, base.files[name]) : stock(name));
    const at = async (name: string) => { const t = await open(name), r = this.painter.resample(t, size); t.dispose(); return r; };
    const bare = () => this.painter.resample(this.painter.clean, size);
    let ground = over ? (base?.files[texture + OVER] ? await at(texture + OVER) : bare()) : await at(texture), px = new Uint8Array();
    // Two materials can share one texture; each adds its own triangles on top of the last.
    for (const p of sets) {
      const under = p.canvas!.under, color = !surface ? ground : under ? bare() : await at(p.set.texture);
      const c = this.painter.create(p.set, color.texture, size, surface ? ground.texture : null, under);
      c.extra = p.canvas?.extra;
      this.painter.compose(c, this.layers);
      if (surface && !c.finished) { this.painter.dispose(c); color.dispose(); continue; }
      px = this.painter.read(c, surface ? "finished" : "out") as Uint8Array<ArrayBuffer>;
      const next = this.painter.again(c, surface ? "finished" : "out");
      this.painter.dispose(c);
      if (surface) color.dispose();
      ground.dispose();
      ground = next;
    }
    ground.dispose();
    return px;
  }

  async waitForImages() {
    for (const l of this.layers) if (l.kind === "decal") this.image(l.image);
    for (let i = 0; i < 200 && [...this.images.values()].includes("loading"); i++) await new Promise((r) => setTimeout(r, 25));
  }
}
