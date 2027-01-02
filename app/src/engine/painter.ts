import {
  AddEquation, BufferAttribute, BufferGeometry, Camera, Color, CustomBlending, DstColorFactor, GLSL3, HalfFloatType, LinearFilter, LinearMipmapLinearFilter,
  MaxEquation, Mesh, NearestFilter, NoBlending, NoColorSpace, OneFactor, OneMinusSrcAlphaFactor, OneMinusSrcColorFactor, RawShaderMaterial, RedFormat, RepeatWrapping, RGBAFormat, RGFormat, Scene,
  DataTexture, Texture, UnsignedByteType, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget, ZeroFactor, type IUniform, type Side, DoubleSide,
} from "three";
import * as glsl from "./shaders.ts";
import type { PartSet } from "./model.ts";
import type { Under } from "./surface.ts";
import { STYLES, type Blend, type Coat, type Decal, type Finish, type Layer, type Stroke } from "./types.ts";

const { SEGMENTS } = glsl;

type Baked = { target: WebGLRenderTarget; strokes: Stroke[] };
export type Canvas = {
  set: PartSet;
  size: number;
  base: Texture;
  offset: WebGLRenderTarget;
  /** What the aircraft shows. Mipmapped. */
  out: WebGLRenderTarget;
  /** Gloss, metal and surface relief as the game made them, and with the layers' finish written in. */
  surface: Texture | null;
  finished: WebGLRenderTarget | null;
  paint: Map<string, Baked>;
  keep: WebGLRenderTarget | null;
  /** Walls of the cockpit that wear this texture too. What is put on them is drawn with their shape, and nothing else is. */
  extra?: PartSet;
  /** The padding already knows the walls. */
  joined?: boolean;
  /** A tank: `out` holds only the paint, multiplied by how solid it is, and this is what lies under it. */
  under?: Under;
  ground?: WebGLRenderTarget;
  /** The stroke in progress, which grows from picture to picture. Each canvas has its own: in a shared one they would show each other's. */
  stroke?: WebGLRenderTarget;
};

export type Live = { layer: string; stroke: Stroke };

const material = (vertexShader: string, fragmentShader: string, uniforms: Record<string, unknown>, side: Side = DoubleSide) =>
  new RawShaderMaterial({
    glslVersion: GLSL3, vertexShader, fragmentShader, side, depthTest: false, depthWrite: false, blending: NoBlending,
    uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value } as IUniform])),
  });

function blend(m: RawShaderMaterial, mode: "over" | "max" | "erase" | "add") {
  m.blending = CustomBlending;
  m.blendEquation = mode === "max" ? MaxEquation : AddEquation;
  m.blendSrc = mode === "erase" ? ZeroFactor : OneFactor;
  m.blendDst = mode === "max" || mode === "add" ? OneFactor : OneMinusSrcAlphaFactor;
  // The aircraft's own alpha channel is data for the game; painting must leave it alone.
  m.blendSrcAlpha = mode === "over" ? OneFactor : null;
  m.blendDstAlpha = mode === "over" ? OneMinusSrcAlphaFactor : null;
  return m;
}

/** Colour goes over what is there, alpha stays as it was. For the final image only. */
function mix(m: RawShaderMaterial, how: Blend) {
  m.blending = CustomBlending;
  m.blendEquation = AddEquation;
  // Layers arrive with colour already multiplied by their alpha.
  m.blendSrc = how === "multiply" ? DstColorFactor : OneFactor;
  m.blendDst = how === "screen" ? OneMinusSrcColorFactor : how === "add" ? OneFactor : OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = ZeroFactor;
  m.blendDstAlpha = OneFactor;
  return m;
}
/** On glass the alpha is what makes a picture solid, so there it is painted too. */
function onGlass(m: RawShaderMaterial) {
  m.blending = CustomBlending;
  m.blendEquation = AddEquation;
  m.blendSrc = m.blendSrcAlpha = OneFactor;
  m.blendDst = m.blendDstAlpha = OneMinusSrcAlphaFactor;
  return m;
}
const NEEDS_UNDER = new Set<Blend>(["overlay", "color"]);
const MODES: Record<Blend, number> = { overlay: 0, color: 1, multiply: 2, screen: 3, add: 4, normal: -1 };
/** Starts empty, and its alpha says where it is painted: cockpit glass, and the skin of a tank. */
const alone = (c: Canvas) => !!c.set.pane || !!c.under;

/** Red is gloss and blue is metal in the game's surface texture; green and alpha are the relief and stay untouched. */
const FINISH: Record<Finish, [number, number] | null> = { keep: null, matte: [0.12, 0], satin: [0.45, 0], gloss: [0.82, 0], metal: [0.55, 1], chrome: [0.97, 1] };

const rgb = (hex: string) => new Color().setStyle(hex, NoColorSpace);
const same = (a: Stroke[], b: Stroke[], n: number) => { for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; };

const sheetOf = (s: PartSet) => s.paint ?? s.geometry;

/** Draws layers into the aircraft's textures. Everything happens on the GPU, in texture space. */
export class Painter {
  private scene = new Scene();
  private camera = new Camera();
  private mesh: Mesh;
  private quad = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  private scratch = new Map<string, WebGLRenderTarget>();
  private segA = Array.from({ length: SEGMENTS }, () => new Vector4());
  private segB = Array.from({ length: SEGMENTS }, () => new Vector4());
  private segN = Array.from({ length: SEGMENTS }, () => new Vector3());

  private cover = blend(material(glsl.FLAT_VS, glsl.COVER_FS, {}), "add");
  private above = material(glsl.ABOVE_VS, glsl.ABOVE_FS, { map: new Vector4() });
  private seed = material(glsl.QUAD_VS, glsl.SEED_FS, { tCover: null });
  private flood = material(glsl.QUAD_VS, glsl.FLOOD_FS, { tOffset: null, step_: 1 });
  private brush = blend(material(glsl.FLAT_VS, glsl.BRUSH_FS, { a: this.segA, b: this.segB, n: this.segN, count: 0, hardness: 0.5, texel: 0, spray: 0 }), "max");
  private bake = blend(material(glsl.QUAD_VS, glsl.BAKE_FS, { tMask: null, color: new Color(), opacity: 1 }), "over");
  private rub = blend(material(glsl.QUAD_VS, glsl.BAKE_FS, { tMask: null, color: new Color(), opacity: 1 }), "erase");
  private baseMat = material(glsl.QUAD_VS, glsl.BASE_FS, { tBase: null });
  private paneMat = material(glsl.QUAD_VS, glsl.PANE_FS, { tBase: null });
  private straightMat = material(glsl.QUAD_VS, glsl.STRAIGHT_FS, { tBase: null });
  private coat = material(glsl.QUAD_VS, glsl.COAT_FS, { tBase: null, wears: 0, detail: 0, opacity: 1, tKeep: null, keep: 0, finish: new Vector4(0, 0, 0, 0), color: new Color() });
  private camo = material(glsl.FLAT_VS, glsl.CAMO_FS, { style: 1, colors: [0, 1, 2, 3].map(() => new Color()), count: 2, scale: 1, soft: 0, seed: 1, angle: 0, lo: new Vector3(), hi: new Vector3() });
  private paintMat = material(glsl.QUAD_VS, glsl.PAINT_FS, { tBase: null, wears: 0, detail: 0, opacity: 1, tKeep: null, keep: 0, finish: new Vector4(0, 0, 0, 0), tPaint: null, tMask: null, tOffset: null, live: false, erase: false, color: new Color(), strength: 1 });
  private combine = material(glsl.QUAD_VS, glsl.COMBINE_FS, { tUnder: null, tLayer: null, mode: 0 });
  private overlay = material(glsl.QUAD_VS, glsl.OVERLAY_FS, { tUnder: null, tLayer: null, tGround: null, mode: 0 });
  private pattern = material(glsl.PATTERN_VS, glsl.PATTERN_FS, { tCamo: null });
  private groundMat = material(glsl.QUAD_VS, glsl.GROUND_FS, { tOwn: null, tPattern: null, tOffset: null });
  private decal = blend(material(glsl.FLAT_VS, glsl.DECAL_FS, { tImage: null, center: new Vector3(), right: new Vector3(), up: new Vector3(), dir: new Vector3(), size: new Vector3(), flip: new Vector2(1, 1), both: 0 }), "over");
  private shift = material(glsl.QUAD_VS, glsl.SHIFT_FS, { tBase: null, wears: 0, detail: 0, opacity: 1, tKeep: null, keep: 0, finish: new Vector4(0, 0, 0, 0), tPaint: null, tOffset: null });
  /** Size of the whole aircraft, for patterns that run from one end to the other. */
  bounds = { lo: new Vector3(), hi: new Vector3(1, 1, 1) };

  constructor(private renderer: WebGLRenderer, private image: (name: string) => Texture | null) {
    this.mesh = new Mesh(this.quad, this.baseMat);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  private target(size: number, kind: "rgba" | "mask" | "offset", mips = false) {
    const t = new WebGLRenderTarget(size, size, {
      format: kind === "rgba" ? RGBAFormat : kind === "mask" ? RedFormat : RGFormat,
      type: kind === "offset" ? HalfFloatType : UnsignedByteType,
      minFilter: mips ? LinearMipmapLinearFilter : NearestFilter,
      magFilter: mips ? LinearFilter : NearestFilter,
      depthBuffer: false, generateMipmaps: false, colorSpace: NoColorSpace, ...(mips ? { wrapS: RepeatWrapping, wrapT: RepeatWrapping } : {}),
      anisotropy: mips ? Math.min(8, this.renderer.capabilities.getMaxAnisotropy()) : 1,
    });
    return t;
  }

  /** Shared working textures, one of each per size. */
  private temp(size: number, kind: "rgba" | "mask", slot = "") {
    const key = `${kind}${size}${slot}`;
    let t = this.scratch.get(key);
    if (!t) this.scratch.set(key, (t = this.target(size, kind)));
    return t;
  }

  private draw(to: WebGLRenderTarget, geometry: BufferGeometry, m: RawShaderMaterial, uniforms: Record<string, unknown>, clear = false) {
    for (const k in uniforms) m.uniforms[k].value = uniforms[k];
    this.mesh.geometry = geometry;
    this.mesh.material = m;
    const r = this.renderer;
    const [was, auto] = [r.getRenderTarget(), r.autoClear];
    r.autoClear = false;
    r.setRenderTarget(to);
    if (clear) { r.setClearColor(0, 0); r.clear(true, false, false); }
    r.render(this.scene, this.camera);
    r.setRenderTarget(was);
    r.autoClear = auto;
  }

  /** A copy with a mip chain, for textures that arrive with only their largest level. */
  resample(source: Texture, size: number) {
    const t = this.target(size, "rgba", true);
    t.texture.generateMipmaps = true;
    this.draw(t, this.quad, this.baseMat, { tBase: source });
    return t;
  }

  /** Nothing painted: what a tank's canvas starts from. */
  readonly clean = (() => { const t = new DataTexture(new Uint8Array(4), 1, 1); t.needsUpdate = true; return t; })();

  create(set: PartSet, base: Texture, size: number, surface: Texture | null = null, under?: Under): Canvas {
    return { set, size, base, surface, under, finished: null, offset: this.spread([set], size), out: this.target(size, "rgba", true), paint: new Map(), keep: under ? null : this.tyres(set, size) };
  }

  /** What a tank shows without paint, for what has to see it: blending, the flat view and the colour picker. Made when first asked for. */
  ground(c: Canvas): Texture | null {
    if (!c.under || !c.set.geometry.getAttribute("camo")) return null;
    if (!c.ground) {
      const pattern = this.temp(c.size, "rgba", "pattern");
      this.draw(pattern, c.set.geometry, this.pattern, { tCamo: c.under.camo }, true);
      c.ground = this.target(c.size, "rgba", true);
      this.draw(c.ground, this.quad, this.groundMat, { tOwn: c.under.own, tPattern: pattern.texture, tOffset: c.offset.texture });
      this.remip(c.ground);
    }
    return c.ground.texture;
  }

  /** For every texel the way to the nearest one that is on the model. */
  private spread(sets: PartSet[], size: number) {
    const cover = this.target(size, "rgba");
    sets.forEach((s, i) => this.draw(cover, sheetOf(s), this.cover, {}, !i));
    let [a, b] = [this.target(size, "offset"), this.target(size, "offset")];
    this.draw(a, this.quad, this.seed, { tCover: cover.texture });
    for (let step = Math.max(1, size >> 8); step >= 1; step >>= 1) {
      this.draw(b, this.quad, this.flood, { tOffset: a.texture, step_: step });
      [a, b] = [b, a];
    }
    b.dispose();
    cover.dispose();
    return a;
  }
  /** Which of a canvas's parts a layer or a stroke is on. */
  private on(c: Canvas, sets: string[]) { return [c.set, c.extra].filter((s): s is PartSet => !!s && sets.includes(s.key)); }

  /** The part of the texture that wheels use. A repaint of the whole aircraft stops there; a brush does not. */
  private tyres(set: PartSet, size: number) {
    const parts = set.parts.filter((p) => /wh?eel/.test(p.node));
    if (!parts.length) return null;
    const from = set.geometry.index!.array as Uint32Array, index = new Uint32Array(parts.reduce((n, p) => n + p.count, 0));
    parts.reduce((at, p) => (index.set(from.subarray(p.start, p.start + p.count), at), at + p.count), 0);
    const g = new BufferGeometry(), t = this.target(Math.min(2048, size), "rgba");
    for (const n of ["position", "normal", "uv"]) g.setAttribute(n, set.geometry.getAttribute(n));
    g.setIndex(new BufferAttribute(index, 1));
    this.draw(t, g, this.cover, {}, true);
    g.dispose();
    return t;
  }

  dispose(c: Canvas) {
    c.keep?.dispose();
    c.offset.dispose();
    c.out.dispose();
    c.finished?.dispose();
    c.ground?.dispose(); c.ground = undefined;
    c.stroke?.dispose(); c.stroke = undefined;
    c.paint.forEach((p) => p.target.dispose());
    c.paint.clear();
  }

  releaseScratch() {
    for (const id of [...this.pictures.keys()]) this.forget(id);
    this.scratch.forEach((t) => t.dispose());
    this.scratch.clear();
  }

  /**
   * How many times each texel of a small map is used by the model. More than one means paint there shows in several
   * places. Drawn at a quarter pixel of tolerance less than touching triangles need, so shared edges do not count.
   */
  usage(set: PartSet, size = 512) {
    const t = this.target(size, "rgba");
    this.draw(t, sheetOf(set), this.cover, {}, true);
    const px = new Uint8Array(size * size * 4);
    this.renderer.readRenderTargetPixels(t, 0, 0, size, size, px);
    t.dispose();
    return { size, count: (u: number, v: number) => px[(Math.min(size - 1, Math.max(0, Math.floor(v * size))) * size + Math.min(size - 1, Math.max(0, Math.floor(u * size)))) * 4] };
  }

  /** Coverage of points `from`.. of a stroke, added to `mask`. */
  private strokeMask(c: Canvas, s: Stroke, mask: WebGLRenderTarget, from: number, clear: boolean) {
    // Metres per texel, from how much surface the texture covers.
    this.on(c, s.sets).forEach((on, i) => this.trace(sheetOf(on), (Math.sqrt(c.set.area) / c.size) * 1.5, s, mask, from, clear && !i));
  }
  private trace(on: BufferGeometry, texel: number, s: Stroke, mask: WebGLRenderTarget, from: number, clear: boolean) {
    const n = s.points.length / 6, box = on.boundingBox!;
    let count = 0, cleared = !clear;
    const flush = () => {
      if (!count && cleared) return;
      this.draw(mask, on, this.brush, { count, hardness: s.hardness, texel, spray: s.spray }, !cleared);
      cleared = true;
      count = 0;
    };
    for (const side of s.mirror ? [1, -1] : [1]) {
      for (let i = Math.max(0, from - 1); i < Math.max(1, n - 1); i++) {
        const p = i * 6, q = Math.min(i + 1, n - 1) * 6, P = s.points, r = s.radius;
        const [az, bz] = [P[p + 2] * side, P[q + 2] * side];
        if (Math.max(P[p], P[q]) + r < box.min.x || Math.min(P[p], P[q]) - r > box.max.x || Math.max(P[p + 1], P[q + 1]) + r < box.min.y || Math.min(P[p + 1], P[q + 1]) - r > box.max.y || Math.max(az, bz) + r < box.min.z || Math.min(az, bz) - r > box.max.z) continue;
        this.segA[count].set(P[p], P[p + 1], az, r);
        this.segB[count].set(P[q], P[q + 1], bz, r);
        this.segN[count].set(P[p + 3] + P[q + 3], P[p + 4] + P[q + 4], (P[p + 5] + P[q + 5]) * side).normalize();
        if (++count === SEGMENTS) flush();
      }
    }
    flush();
  }

  private pictures = new Map<string, { image: Texture; done: WebGLRenderTarget; shown: WebGLRenderTarget; strokes: Stroke[]; live: number; sheet: BufferGeometry }>();
  private forget(id: string) { const k = this.pictures.get(id); if (k) { k.done.dispose(); k.shown.dispose(); k.sheet.dispose(); this.pictures.delete(id); } }
  /** A picture without what the eraser took out of it. */
  private cut(l: Decal, image: Texture, live: Stroke | null): Texture {
    const strokes = l.erased ?? [];
    if (!strokes.length && !live) { this.forget(l.id); return image; }
    const own = image.image as { width: number; height: number }, aspect = own.height / own.width, size = Math.min(4096, Math.max(256, own.width, own.height));
    if (this.pictures.get(l.id)?.image !== image) this.forget(l.id);
    let k = this.pictures.get(l.id), fresh = !k;
    if (!k) {
      // The picture laid flat, one unit wide, with its middle at the origin.
      const h = aspect / 2, sheet = new BufferGeometry()
        .setAttribute("position", new BufferAttribute(new Float32Array([-0.5, h, 0, 0.5, h, 0, 0.5, -h, 0, -0.5, h, 0, 0.5, -h, 0, -0.5, -h, 0]), 3))
        .setAttribute("normal", new BufferAttribute(new Float32Array(18).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3))
        .setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2));
      sheet.computeBoundingBox();
      this.pictures.set(l.id, (k = { image, done: this.target(size, "rgba"), shown: this.target(size, "rgba", true), strokes: [], live: -1, sheet }));
    }
    let n = k.strokes.length;
    if (fresh || n > strokes.length || !same(k.strokes, strokes, n)) { this.draw(k.done, this.quad, this.baseMat, { tBase: image }, true); n = 0; fresh = true; }
    const texel = (1.5 / size) * Math.max(1, aspect);
    for (; n < strokes.length; n++) {
      const mask = this.temp(size, "mask");
      this.trace(k.sheet, texel, strokes[n], mask, 0, true);
      this.draw(k.done, this.quad, this.rub, { tMask: mask.texture, color: rgb("#000000"), opacity: strokes[n].opacity });
      fresh = true;
    }
    k.strokes = strokes;
    const now = live ? live.points.length : -1;
    if (fresh || now !== k.live) {
      this.draw(k.shown, this.quad, this.baseMat, { tBase: k.done.texture }, true);
      if (live) { const mask = this.temp(size, "mask", "cut"); this.trace(k.sheet, texel, live, mask, 0, true); this.draw(k.shown, this.quad, this.rub, { tMask: mask.texture, color: rgb("#000000"), opacity: live.opacity }); }
      this.remip(k.shown);
      k.live = now;
    }
    return k.shown.texture;
  }

  /** Where the eraser went over a coat. The strokes are laid down like paint; how much of it there is says how much is gone. */
  private gone(c: Canvas, l: Coat, live: Stroke | null): Texture | null {
    const baked = l.erased?.length ? this.bakeStrokes(c, `${l.id} erased`, l.erased, true) : null;
    if (!live) return baked?.texture ?? null;
    const mask = (c.stroke ??= this.target(c.size, "mask")), both = this.temp(c.size, "rgba", "gone"), from = this.liveFrom.get(c.set.key) ?? 0;
    this.strokeMask(c, live, mask, from, from === 0);
    this.liveFrom.set(c.set.key, live.points.length / 6);
    if (baked) this.draw(both, this.quad, this.baseMat, { tBase: baked.texture }, true); else this.clear(both);
    this.draw(both, this.quad, this.bake, { tMask: mask.texture, color: rgb("#ffffff"), opacity: live.opacity });
    return both.texture;
  }

  /** With `solid`, strokes of the eraser are laid down instead of taking away. */
  private bakeStrokes(c: Canvas, id: string, strokes: Stroke[], solid = false) {
    let b = c.paint.get(id);
    const mine = strokes.filter((s) => this.on(c, s.sets).length);
    if (!b) {
      if (!mine.length) return null;
      b = { target: this.target(c.size, "rgba"), strokes: [] };
      c.paint.set(id, b);
      this.clear(b.target);
    }
    // Undo, or an edit further back: start over. Otherwise only the new strokes are drawn.
    let done = b.strokes.length;
    if (done > mine.length || !same(b.strokes, mine, done)) { this.clear(b.target); done = 0; }
    const mask = this.temp(c.size, "mask");
    for (; done < mine.length; done++) {
      const s = mine[done];
      this.strokeMask(c, s, mask, 0, true);
      this.draw(b.target, this.quad, s.erase && !solid ? this.rub : this.bake, { tMask: mask.texture, color: rgb(solid ? "#ffffff" : s.color), opacity: s.opacity });
    }
    b.strokes = mine;
    return b.target;
  }

  private clear(t: WebGLRenderTarget, color?: Color) {
    const r = this.renderer, was = r.getRenderTarget();
    r.setRenderTarget(t);
    r.setClearColor(color ?? 0, color ? 1 : 0);
    r.clear(true, false, false);
    r.setRenderTarget(was);
  }

  private liveFrom = new Map<string, number>();
  /** Forget a stroke in progress. */
  endLive() { this.liveFrom.clear(); }

  /** Draw every layer into `c.out`, and into `c.finished` if any of them changes the finish. */
  compose(c: Canvas, layers: Layer[], live?: Live | null) {
    const key = c.set.key;
    if (c.extra && !c.joined && (touches(layers, c.extra.key) || live?.stroke.sets.includes(c.extra.key))) { c.offset.dispose(); c.offset = this.spread([c.set, c.extra], c.size); c.joined = true; }
    const ids = new Set(layers.map((l) => l.id));
    for (const [id, p] of c.paint) if (!ids.has(id.split(" ")[0])) { p.target.dispose(); c.paint.delete(id); }
    for (const id of this.pictures.keys()) if (!ids.has(id)) this.forget(id);

    type Step = { l: Layer; run(to: WebGLRenderTarget, finish: Vector4): void };
    const steps: Step[] = [];
    for (const l of layers) {
      const drawing = live?.layer === l.id && this.on(c, live.stroke.sets).length ? live.stroke : null;
      if (!l.visible || l.opacity <= 0) continue;
      const end = { tBase: c.under?.own ?? c.base, wears: c.under ? 1 : 0, detail: l.detail, opacity: l.opacity, tKeep: c.keep?.texture ?? null, keep: c.keep && l.kind === "coat" ? 1 : 0 };
      if (l.kind === "paint") {
        const baked = this.bakeStrokes(c, l.id, l.strokes);
        const mask = drawing ? (c.stroke ??= this.target(c.size, "mask")) : this.temp(c.size, "mask");
        if (drawing) {
          const from = this.liveFrom.get(key) ?? 0;
          this.strokeMask(c, drawing, mask, from, from === 0);
          this.liveFrom.set(key, drawing.points.length / 6);
        }
        if (!baked && !drawing) continue;
        const empty = this.temp(c.size, "rgba", "empty");
        if (!baked) this.clear(empty);
        steps.push({ l, run: (to, finish) => this.lay(c, to, l.blend, finish, this.paintMat, {
          ...end, tPaint: (baked ?? empty).texture, tMask: mask.texture, tOffset: c.offset.texture, live: !!drawing, erase: !!drawing?.erase,
          color: rgb(drawing?.color ?? "#000000"), strength: drawing?.opacity ?? 0,
        }) });
      } else if (!this.on(c, l.sets).length) continue;
      else if (l.kind === "coat" && l.style === "solid" && !l.erased?.length && !drawing) steps.push({ l, run: (to, finish) => this.lay(c, to, l.blend, finish, this.coat, { ...end, color: rgb(l.colors[0]) }) });
      else {
        const whole = l.kind === "decal" ? this.image(l.image) : null;
        if (l.kind === "decal" && !whole) continue;
        const image = l.kind === "decal" ? this.cut(l, whole!, drawing) : null, gone = l.kind === "coat" ? this.gone(c, l, drawing) : null;
        steps.push({ l, run: (to, finish) => {
          const t = this.temp(c.size, "rgba", "piece");
          if (l.kind === "decal") this.drawDecal(c, l, image!, t);
          else {
            if (l.style === "solid") this.clear(t, rgb(l.colors[0])); else this.drawCamo(c, l, t);
            if (gone) this.draw(t, this.quad, this.rub, { tMask: gone, color: rgb("#000000"), opacity: 1 });
          }
          this.lay(c, to, l.blend, finish, this.shift, { ...end, tPaint: t.texture, tOffset: c.offset.texture });
        } });
      }
    }
    // Vector4 starts as 0,0,0,1; the last number is what switches the finish on.
    const none = new Vector4(0, 0, 0, 0);
    this.draw(c.out, this.quad, alone(c) ? this.paneMat : this.baseMat, { tBase: c.base }, true);
    for (const s of steps) s.run(c.out, none);
    this.remip(c.out);

    const shiny = c.surface ? steps.filter((s) => FINISH[s.l.finish]) : [];
    if (!shiny.length) { c.finished?.dispose(); c.finished = null; return; }
    c.finished ??= this.target(c.size, "rgba", true);
    this.draw(c.finished, this.quad, this.baseMat, { tBase: c.surface }, true);
    for (const s of shiny) { const [gloss, metal] = FINISH[s.l.finish]!; s.run(c.finished, new Vector4(gloss, 0, metal, 1)); }
    this.remip(c.finished);
  }

  /** Put one finished layer on top of what is there. */
  private lay(c: Canvas, to: WebGLRenderTarget, how: Blend, finish: Vector4, m: RawShaderMaterial, uniforms: Record<string, unknown>) {
    if (finish.w > 0) {
      const gl = this.renderer.getContext();
      this.mesh.onBeforeRender = () => gl.colorMask(true, false, true, false);
      this.mesh.onAfterRender = () => gl.colorMask(true, true, true, true);
      this.draw(to, this.quad, mix(m, "normal"), { ...uniforms, finish });
      this.mesh.onBeforeRender = this.mesh.onAfterRender = () => {};
    } else if (c.under && how !== "normal") {
      const [under, layer] = [this.temp(c.size, "rgba", "under"), this.temp(c.size, "rgba", "layer")], ground = this.ground(c);
      this.draw(under, this.quad, this.baseMat, { tBase: to.texture });
      m.blending = NoBlending;
      this.draw(layer, this.quad, m, { ...uniforms, finish }, true);
      this.draw(to, this.quad, this.overlay, { tUnder: under.texture, tLayer: layer.texture, tGround: ground, mode: MODES[how] });
    } else if (alone(c)) {
      this.draw(to, this.quad, onGlass(m), { ...uniforms, finish });
    } else if (NEEDS_UNDER.has(how)) {
      const [under, layer] = [this.temp(c.size, "rgba", "under"), this.temp(c.size, "rgba", "layer")];
      this.draw(under, this.quad, this.baseMat, { tBase: to.texture });
      m.blending = NoBlending;
      this.draw(layer, this.quad, m, { ...uniforms, finish }, true);
      this.draw(to, this.quad, this.combine, { tUnder: under.texture, tLayer: layer.texture, mode: how === "overlay" ? 0 : 1 });
    } else this.draw(to, this.quad, mix(m, how), { ...uniforms, finish });
  }

  /** Rebuild the smaller copies, once, after the last layer. */
  private remip(t: WebGLRenderTarget) {
    const gl = this.renderer.getContext();
    const handle = (this.renderer.properties.get(t.texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
    if (!handle) return;
    this.renderer.state.bindTexture(gl.TEXTURE_2D, handle);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.renderer.state.unbindTexture();
  }

  private drawCamo(c: Canvas, l: Coat, t: WebGLRenderTarget) {
    this.draw(t, sheetOf(c.set), this.camo, {
      style: STYLES.indexOf(l.style), colors: [0, 1, 2, 3].map((i) => rgb(l.colors[Math.min(i, l.colors.length - 1)])), count: Math.min(4, l.colors.length),
      scale: l.scale, soft: l.soft, seed: l.seed, angle: l.angle, lo: this.bounds.lo, hi: this.bounds.hi,
    }, true);
  }

  /** The aircraft from above in one grey, lit a little from the front, for layer pictures. */
  silhouette(sets: PartSet[], lo: number[], hi: number[], w: number, h: number) {
    const t = new WebGLRenderTarget(w, h, { depthBuffer: false, generateMipmaps: false, colorSpace: NoColorSpace });
    const scale = Math.min((w * 0.93) / (hi[0] - lo[0]), (h * 0.93) / (hi[2] - lo[2])), mid = (lo[0] + hi[0]) / 2;
    sets.forEach((s, i) => this.draw(t, s.geometry, this.above, { map: new Vector4(mid, 0, (2 * scale) / w, (2 * scale) / h) }, i === 0));
    const px = new Uint8Array(w * h * 4);
    this.renderer.readRenderTargetPixels(t, 0, 0, w, h, px);
    t.dispose();
    return { pixels: new ImageData(new Uint8ClampedArray(px), w, h), scale, mid };
  }

  /** What a pattern looks like, on a flat 5 x 3.3 metre sheet. */
  swatch(l: Coat, w = 144, h = 96) {
    const t = new WebGLRenderTarget(w, h, { depthBuffer: false, generateMipmaps: false, colorSpace: NoColorSpace });
    const metres = l.style === "fade" ? 1 : 5;
    this.sheet ??= new BufferGeometry()
      .setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2))
      .setAttribute("normal", new BufferAttribute(new Float32Array(18).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    this.sheet.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1].map((v, i) => (i % 3 === 2 ? v * metres * 0.667 : v * metres))), 3));
    const flat = l.style === "fade" ? { ...l, angle: 90 } : l;
    this.draw(t, this.sheet, this.camo, {
      style: Math.max(1, STYLES.indexOf(l.style)), colors: [0, 1, 2, 3].map((i) => rgb(l.colors[Math.min(i, l.colors.length - 1)])), count: l.style === "solid" ? 1 : Math.min(4, l.colors.length),
      scale: l.scale, soft: l.soft, seed: l.seed, angle: flat.angle, lo: new Vector3(), hi: new Vector3(1, 1, 1),
    }, true);
    const px = new Uint8Array(w * h * 4);
    this.renderer.readRenderTargetPixels(t, 0, 0, w, h, px);
    t.dispose();
    return new ImageData(new Uint8ClampedArray(px), w, h);
  }
  private sheet: BufferGeometry | null = null;

  private drawDecal(c: Canvas, l: Decal, image: Texture, t: WebGLRenderTarget) {
    const h = l.width * l.aspect;
    (l.mirror ? [1, -1] : [1]).flatMap((side) => this.on(c, l.sets).map((on) => [side, on] as const)).forEach(([side, on], i) => {
      const dir = new Vector3(l.normal[0], l.normal[1], l.normal[2] * side).normalize();
      const up = new Vector3(l.up[0], l.up[1], l.up[2] * side);
      up.addScaledVector(dir, -up.dot(dir)).normalize();
      this.draw(t, sheetOf(on), this.decal, {
        tImage: image, center: new Vector3(l.position[0], l.position[1], l.position[2] * side),
        right: new Vector3().crossVectors(up, dir), up, dir, size: new Vector3(l.width, h, Math.max(l.width, h) * 0.5), flip: new Vector2(l.flip ? -1 : 1, l.tip ? -1 : 1), both: c.set.pane ? 1 : 0,
      }, i === 0);
    });
  }

  /** What was painted, as the game wants it. */
  private final(c: Canvas) {
    if (!alone(c)) return c.out;
    const t = this.temp(c.size, "rgba", "straight");
    this.draw(t, this.quad, this.straightMat, { tBase: c.out.texture }, true);
    return t;
  }

  read(c: Canvas, which: "out" | "finished" = "out") {
    const px = new Uint8Array(c.size * c.size * 4);
    this.renderer.readRenderTargetPixels(which === "out" ? this.final(c) : c.finished!, 0, 0, c.size, c.size, px);
    return px;
  }

  /** A copy of it to paint the next part on. */
  again(c: Canvas, which: "out" | "finished" = "out") { return this.resample((which === "out" ? this.final(c) : c.finished!).texture, c.size); }

  colorAt(c: Canvas, u: number, v: number) {
    const px = new Uint8Array(4), at = [Math.min(c.size - 1, Math.floor(u * c.size)), Math.min(c.size - 1, Math.floor(v * c.size))] as const;
    this.renderer.readRenderTargetPixels(c.out, ...at, 1, 1, px);
    if (c.under && px[3] < 255 && this.ground(c)) {
      const under = new Uint8Array(4);
      this.renderer.readRenderTargetPixels(c.ground!, ...at, 1, 1, under);
      for (let i = 0; i < 3; i++) px[i] = Math.min(255, Math.round(px[i] + under[i] * (1 - px[3] / 255)));
    }
    return `#${[...px.subarray(0, 3)].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
  }
}

/** Which layers can change what a set looks like. */
export function touches(layers: Layer[], key: string, finish = false) {
  return layers.some((l) => l.visible && l.opacity > 0 && (!finish || l.finish !== "keep") && (l.kind === "paint" ? l.strokes.some((s) => s.sets.includes(key)) : l.sets.includes(key)));
}
