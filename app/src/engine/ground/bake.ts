import {
  AddEquation, BufferAttribute, BufferGeometry, Camera, Color, CompressedArrayTexture, CompressedTexture, CustomBlending, DataTexture, ExternalTexture, FloatType, GLSL3, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Mesh, NearestFilter,
  NoBlending, NoColorSpace, OneFactor, OneMinusSrcAlphaFactor, RawShaderMaterial, RedFormat, RepeatWrapping, RGBAFormat, RGBAIntegerFormat, RGBA_S3TC_DXT1_Format, Scene, SrcAlphaFactor, SRGBColorSpace, Texture, UnsignedByteType,
  UnsignedIntType, Vector3, Vector4, WebGLRenderTarget, ZeroFactor, type IUniform, type WebGLRenderer,
} from "three";
import { bytes } from "../../api.ts";
import { BLOCKS } from "../textures.ts";
import { block, num, pair, text, type Land, type Settings } from "./data.ts";
import { DECAL, DECAL_VS, FLAT, KINDS, PACK_COLOR, PACK_REST, PLAIN, SHEET, SPLAT } from "./glsl.ts";

/** A square of land seen from above: how wide, where its middle is, how many pixels. */
export type View = { size: number; mid: [number, number]; pixels: number };
/** The painted land: one sharp square around the aircraft, and wider ones as layers of an array. */
export type Painted = { near: View; far: View[]; color: [Texture, Texture]; slopes: [Texture, Texture]; rest: [Texture, Texture]; bytes: number; dispose(): void };

const PIECE = 1024;
type Blocks = { code: string; width: number; height: number; mips: { data: Uint8Array; width: number; height: number }[] };

/** Fetches textures for as long as the painting takes; nothing of them stays. */
export class Paints {
  private raw = new Map<string, Promise<Blocks | null>>();
  private made = new Map<string, Promise<Texture | null>>();
  private all: Texture[] = [];
  loaded = 0;

  /** As the pack holds it: blocks for the graphics card. */
  blocks(name: string, size: number): Promise<Blocks | null> {
    const key = `${name}@${size}`;
    let p = this.raw.get(key);
    if (!p) this.raw.set(key, (p = bytes("surface", { name, size }).then((b) => {
      const d = new DataView(b), w = d.getUint32(0, true), h = d.getUint32(4, true), code = String.fromCharCode(...new Uint8Array(b, 8, 4)), n = Math.max(1, d.getUint32(12, true)), mips: Blocks["mips"] = [];
      if (!BLOCKS[code] && code !== "ATI1") return null;
      this.loaded += b.byteLength;
      for (let i = 0, at = 16; i < n; i++) {
        const mw = Math.max(1, w >> i), mh = Math.max(1, h >> i), len = Math.ceil(mw / 4) * Math.ceil(mh / 4) * (code === "DXT1" || code === "ATI1" ? 8 : 16);
        if (at + len > b.byteLength) break;
        mips.push({ data: new Uint8Array(b, at, len), width: mw, height: mh }); at += len;
      }
      return mips.length ? { code, width: w, height: h, mips } : null;
    }).catch((e) => (console.info("ground", name, String(e)), null))));
    return p;
  }

  private ready<T extends Texture>(t: T, color: boolean): T {
    t.colorSpace = color ? SRGBColorSpace : NoColorSpace; t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
    this.all.push(t);
    return t;
  }

  one(name: string, size: number, color: boolean): Promise<Texture | null> {
    if (!name) return Promise.resolve(null);
    const key = `${name}@${size}@${color}`;
    let p = this.made.get(key);
    if (!p) this.made.set(key, (p = this.blocks(name, size).then((b) => b && BLOCKS[b.code] ? this.ready(new CompressedTexture(b.mips, b.width, b.height, BLOCKS[b.code]), color) : null)));
    return p;
  }

  /** Several textures as layers; one of another size or kind is replaced by the first. */
  async stack(names: string[], size: number, color: boolean): Promise<Texture | null> {
    const got = await Promise.all(names.map((n) => this.blocks(n, size))), a = got.find((b) => b && BLOCKS[b.code]);
    if (!a) return null;
    const same = got.map((b) => (b && b.code === a.code && b.width === a.width && b.height === a.height && b.mips.length === a.mips.length ? b : a));
    const mips = a.mips.map((m, l) => { const data = new Uint8Array(m.data.length * same.length); same.forEach((b, i) => data.set(b.mips[l].data, i * m.data.length)); return { data, width: m.width, height: m.height }; });
    return this.ready(new CompressedArrayTexture(mips as never, a.width, a.height, names.length, BLOCKS[a.code]), color);
  }

  numbers(t: DataTexture) { t.minFilter = t.magFilter = NearestFilter; t.generateMipmaps = false; t.unpackAlignment = 1; t.needsUpdate = true; this.all.push(t); return t; }
  add<T extends Texture>(t: T) { this.all.push(t); return t; }
  dispose() { for (const t of this.all) t.dispose(); this.all = []; this.raw.clear(); this.made.clear(); }
}

const flat = (r: number, g: number, b: number, a: number) => { const t = new DataTexture(new Uint8Array([r, g, b, a]), 1, 1, RGBAFormat, UnsignedByteType); t.needsUpdate = true; return t; };
const overlaps = (a: number[], x0: number, z0: number, x1: number, z1: number) => a[0] < x1 && a[2] > x0 && a[1] < z1 && a[3] > z0;

export class Baker {
  private paints = new Paints();
  private scene = new Scene();
  private camera = new Camera();
  private sheet = new BufferGeometry();
  private tile = { value: new Vector4() };
  private slopes = { value: true };
  private made: { dispose(): void }[] = [];
  /** What can be seen in a piece of land, by the area it covers. */
  private lays: { mesh: Mesh; area: number[]; levels: number }[] = [];
  private stop = false;
  /** Milliseconds for textures and for painting, for the measurements. */
  took = { textures: 0, painting: 0, megabytes: 0 };
  private land!: Land;
  /** Translating the shaders takes Windows seconds. Started before anything else, that passes beside the loading. */
  private warm: Promise<unknown>;

  constructor(private renderer: WebGLRenderer) {
    this.sheet.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.made.push(this.sheet);
    const first = new Scene();
    for (const f of [SPLAT, KINDS, PLAIN]) first.add(new Mesh(this.sheet, this.material(f, {}, false)));
    first.add(new Mesh(this.sheet, this.material(DECAL, {}, true, DECAL_VS)), new Mesh(this.sheet, this.packer(PACK_COLOR, {})), new Mesh(this.sheet, this.packer(PACK_REST, {})));
    this.warm = renderer.compileAsync(first, this.camera).catch(() => {});
  }

  private packer(fragmentShader: string, uniforms: Record<string, IUniform>) {
    const m = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: FLAT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending });
    this.made.push(m);
    return m;
  }

  private material(fragmentShader: string, uniforms: Record<string, IUniform>, over: boolean, vertexShader = SHEET) {
    const m = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: `precision highp float; precision highp int; ${vertexShader}`, fragmentShader, uniforms: { uTile: this.tile, uSlopes: this.slopes, ...uniforms }, depthTest: false, depthWrite: false, transparent: true, side: 2,
      blending: CustomBlending, blendEquation: AddEquation, blendSrc: over ? SrcAlphaFactor : OneFactor, blendDst: over ? OneMinusSrcAlphaFactor : OneFactor, blendSrcAlpha: over ? ZeroFactor : OneFactor, blendDstAlpha: OneFactor });
    this.made.push(m);
    return m;
  }

  private add(geometry: BufferGeometry, material: RawShaderMaterial, order: number, area: number[], levels = 1) {
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false; mesh.renderOrder = order; mesh.matrixAutoUpdate = false;
    this.scene.add(mesh);
    this.lays.push({ mesh, area, levels });
  }

  // ---- what there is to paint ---------------------------------------------------------------------------------------

  private async classes(fine: boolean) {
    const { land, paints } = this, w = land.weights, [W, H] = w.across, size = fine ? 1024 : 512;
    const atlas = paints.add(new CompressedTexture([{ data: w.blocks, width: w.width, height: w.height }], w.width, w.height, RGBA_S3TC_DXT1_Format));
    atlas.minFilter = atlas.magFilter = LinearFilter; atlas.needsUpdate = true;
    const tint = await paints.one(land.tint, 1024, true), none = paints.add(flat(0, 128, 255, 0)), grey = paints.add(flat(255, 255, 255, 255)), dark = paints.add(flat(0, 0, 0, 255));
    await Promise.all(land.classes.map(async (c, n) => {
      const cells = new Float32Array(W * H * 4), area = [Infinity, Infinity, -Infinity, -Infinity];
      w.mixes.forEach(([page, second, classes], i) => {
        const me = classes.indexOf(n);
        cells.set([me, classes.length, page, second], i * 4);
        if (me < 0) return;
        const x = ((i % W) + w.origin[0]) * w.cell, z = -((Math.floor(i / W) + w.origin[1] + 1) * w.cell);
        area[0] = Math.min(area[0], x); area[1] = Math.min(area[1], z); area[2] = Math.max(area[2], x + w.cell); area[3] = Math.max(area[3], z + w.cell);
      });
      if (area[0] > area[2]) return;
      const [sx, sz] = pair(c, "size", [16, 16]), [ox, oz] = pair(c, "offset", [0, 0]);
      const common = {
        uWeights: { value: atlas }, uCells: { value: paints.numbers(new DataTexture(cells, W, H, RGBAFormat, FloatType)) }, uGrid: { value: new Vector4(w.cell, w.origin[0], w.origin[1], 0) }, uPage: { value: new Vector4(w.inner, w.border, w.page, w.perRow) },
        uTint: { value: tint ?? grey }, uTinted: { value: !!tint }, uPlace: { value: new Vector4(ox, oz, sx, sz) }, uMap: { value: (await paints.one(text(c, "texture"), 2048, true)) ?? grey },
      };
      const material = text(c, "shader").startsWith("landmesh_indexed") ? await this.kinds(c, common, size) : text(c, "splattingmap") ? await this.splat(c, common, size, none, grey, dark) : await this.plain(c, common, size, none, grey);
      if (material && !this.stop) this.add(this.sheet, material, -100 + n, area);
    }));
  }

  private async splat(c: Settings, common: Record<string, IUniform>, size: number, none: Texture, grey: Texture, dark: Texture) {
    const names = ["Red", "Green", "Blue", "Black"], whole = num(c, "detailSize", 16.13), of = (k: string, o: number) => new Vector4(...(names.map((n) => num(c, k + n, o)) as [number, number, number, number]));
    const [mask, ...rest] = await Promise.all([this.paints.one(text(c, "splattingmap"), 2048, false), ...names.map((n) => this.paints.one(text(c, `detail${n}`), size, true)), ...names.map((n) => this.paints.one(text(c, `detail2${n}`), size, false))]);
    const u: Record<string, IUniform> = { ...common, uMask: { value: mask ?? dark }, uSizes: { value: of("detailSize", whole) }, uBumps: { value: of("bumpScale", 1) }, uLow: { value: of("displacementMin", -0.1) }, uHigh: { value: of("displacementMax", 0.2) }, uPools: { value: of("puddleScale", 0.5) } };
    for (let i = 0; i < 4; i++) { u[`uColor${i}`] = { value: rest[i] ?? grey }; u[`uSurface${i}`] = { value: rest[i + 4] ?? none }; }
    return this.material(SPLAT, u, false);
  }

  private async plain(c: Settings, common: Record<string, IUniform>, size: number, none: Texture, grey: Texture) {
    const [d, r] = await Promise.all([this.paints.one(text(c, "detailmap"), size, true), this.paints.one(text(c, "detailmap_r"), size, false)]);
    return this.material(PLAIN, { ...common, uFine: { value: !!d }, uColor0: { value: d ?? grey }, uSurface0: { value: r ?? none }, uSizes: { value: new Vector4().setScalar(num(c, "detailSize", 16.13)) }, uBumps: { value: new Vector4() } }, false);
  }

  private async kinds(c: Settings, common: Record<string, IUniform>, size: number) {
    const map = this.land.maps.find((m) => m.name === text(block(c, "landClassTextures"), "indices")), details = block(c, "details"), p = block(c, "landClassParams");
    if (!map || !details) return null;
    const scheme = block(details, "scheme"), own = details.blocks.filter((b) => !["scheme", "detail", "detail_group"].includes(b.name)), list = details.blocks.filter((b) => b.name === "detail");
    const [colors, surfaces] = await Promise.all([this.paints.stack(own.map((b) => text(b, "albedo")), size, true), this.paints.stack(own.map((b) => text(b, "reflectance")), size, false)]);
    if (!colors || !surfaces || !list.length) return null;
    const layer = (b: Settings, k: string) => Math.max(0, own.findIndex((o) => o.name === (text(b, k) || text(scheme, k)))), both = (b: Settings, k: string, o: number) => pair(b, k, pair(scheme, k, [o, o]));
    const table = new Float32Array(list.length * 12);
    list.forEach((b, i) => table.set([layer(b, "texture"), layer(b, "second"), ...both(b, "random_flowmap", 0), ...both(b, "height_scale", 0.25), ...both(b, "normal_scale", 1), ...both(b, "detail_weights_mul", 1), ...both(b, "invert_height", 0)], i * 12));
    return this.material(KINDS, { ...common, uColors: { value: colors }, uSurfaces: { value: surfaces }, uKinds: { value: this.paints.numbers(new DataTexture(table, 3, list.length, RGBAFormat, FloatType)) }, uNumbers: { value: this.paints.numbers(new DataTexture(map.of, map.width, map.height, RedFormat, UnsignedByteType)) },
      uRepeat: { value: new Vector4(num(p, "detailMul1", 6), num(p, "detailMul2", 6), num(p, "randomRotatePeriod", 73), num(p, "randomVariationPeriod", 1)) } }, false);
  }

  /** `pixel` says how many metres one pixel covers where a decal lies, which decides how large its texture has to be. */
  private async decals(pixel: (area: number[]) => number, most: (area: number[]) => number) {
    const { land } = this, n = land.points.length / 5, place = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { place[i * 3] = land.points[i * 5]; place[i * 3 + 1] = land.points[i * 5 + 1]; place[i * 3 + 2] = land.points[i * 5 + 4]; uv[i * 2] = land.points[i * 5 + 2]; uv[i * 2 + 1] = land.points[i * 5 + 3]; }
    const position = new BufferAttribute(place, 3), coordinates = new BufferAttribute(uv, 2), index = new BufferAttribute(land.index, 1), sizes = land.materials.map(() => 0), covers = land.materials.map(() => 0);
    for (const d of land.decals) {
      // Metres for one length of the texture, from the first corner that has any size.
      let metres = 0;
      for (let i = d.first; i < d.first + d.count && !metres; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => land.index[i + k] * 5), P = land.points, side = (p: number, q: number, k: number) => P[p + k] - P[q + k];
        const place = Math.abs(side(b, a, 0) * side(c, a, 1) - side(c, a, 0) * side(b, a, 1)), picture = Math.abs(side(b, a, 2) * side(c, a, 3) - side(c, a, 2) * side(b, a, 3));
        if (place > 1e-3 && picture > 1e-7) metres = Math.sqrt(place / picture);
      }
      sizes[d.material] = Math.max(sizes[d.material], Math.min(most(d.area), Math.max(64, 2 ** Math.ceil(Math.log2((metres || 8) / pixel(d.area))))));
      covers[d.material] += Math.min(1600, (d.area[2] - d.area[0]) * (d.area[3] - d.area[1])) * Number(most(d.area) > 2048);
    }
    // The largest size is 20 MB a piece: only for the two kinds that cover most of the ground close by.
    sizes.map((s, i) => [s, covers[i], i]).filter((s) => s[0] > 2048).sort((a, b) => b[1] - a[1]).slice(2).forEach(([, , i]) => { sizes[i] = 2048; });
    const none = this.paints.add(flat(40, 128, 255, 0));
    const materials = await Promise.all(land.materials.map(async (m, i) => {
      if (!sizes[i] || !m.color) return null;
      const [c, s] = await Promise.all([this.paints.one(m.color, sizes[i], true), this.paints.one(m.surface, Math.min(2048, sizes[i]), false)]);
      return c && this.material(DECAL, { uColor0: { value: c }, uSurface0: { value: s ?? none }, uAbove: { value: m.above }, uBump: { value: m.bump }, uRelief: { value: new Vector3(m.low, m.high, m.puddle) } }, true, DECAL_VS);
    }));
    land.decals.forEach((d, i) => {
      const material = materials[d.material];
      if (!material || this.stop) return;
      const g = new BufferGeometry();
      g.setAttribute("position", position); g.setAttribute("uv", coordinates); g.setIndex(index); g.setDrawRange(d.first, d.count);
      this.made.push(g);
      this.add(g, material, i, d.area);
    });
  }

  // ---- painting --------------------------------------------------------------------------------------------------------

  /** Paints all squares, the widest first, a few pieces for each picture on the screen. `shown` is called when a square is ready. */
  async paint(land: Land, near: View, far: View[], shown: (p: Painted, ready: number) => void): Promise<Painted | null> {
    this.land = land;
    const t0 = performance.now(), gl = this.renderer.getContext() as WebGL2RenderingContext;
    const s3tc = gl.getExtension("WEBGL_compressed_texture_s3tc"), srgb = gl.getExtension("WEBGL_compressed_texture_s3tc_srgb"), rgtc = gl.getExtension("EXT_texture_compression_rgtc");
    if (!s3tc || !srgb || !rgtc) { console.warn("ground: this graphics card cannot hold compressed land"); return null; }
    const inside = (v: View, a: number[]) => overlaps(a, v.mid[0] - v.size / 2, v.mid[1] - v.size / 2, v.mid[0] + v.size / 2, v.mid[1] + v.size / 2);
    await Promise.all([this.classes(true), this.decals((a) => { const v = [near, ...far].find((v) => inside(v, a)) ?? far.at(-1)!; return v.size / v.pixels; }, (a) => (inside(near, a) ? 4096 : inside(far[0], a) ? 2048 : 512))]);
    await this.warm;
    if (this.stop) return null;
    this.took.textures = performance.now() - t0; this.took.megabytes = this.paints.loaded / 1048576;

    const kinds = [srgb.COMPRESSED_SRGB_S3TC_DXT1_EXT, rgtc.COMPRESSED_RED_GREEN_RGTC2_EXT, s3tc.COMPRESSED_RGBA_S3TC_DXT5_EXT], wideKinds = [kinds[0], kinds[2], kinds[2]], levels = (n: number) => { let l = 1; while ((n >> l) >= 8 && (n >> l) % 8 === 0) l++; return l; }, forArray = { value: false };
    const smooth = Math.min(8, this.renderer.capabilities.getMaxAnisotropy()), aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    const wide = far[0].pixels, own: WebGLTexture[] = [];
    let total = 0;
    const store = (target: number, n: number, kind: number, layers: number) => {
      const t = gl.createTexture()!; own.push(t);
      gl.bindTexture(target, t);
      if (layers) gl.texStorage3D(target, levels(n), kind, n, n, layers); else gl.texStorage2D(target, levels(n), kind, n, n);
      gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (aniso) gl.texParameterf(target, aniso.TEXTURE_MAX_ANISOTROPY_EXT, smooth);
      total += (n * n * (kind === kinds[0] ? 0.5 : 1) * Math.max(1, layers) * 4) / 3;
      return t;
    };
    const one = kinds.map((k) => store(gl.TEXTURE_2D, near.pixels, k, 0)), many = wideKinds.map((k) => store(gl.TEXTURE_2D_ARRAY, wide, k, far.length));
    this.renderer.resetState();
    const wrap = (t: WebGLTexture, array: boolean) => { const e = new ExternalTexture(t); if (array) (e as unknown as { isArrayTexture: boolean }).isArrayTexture = true; return e as Texture; };
    const both = (i: number) => [wrap(one[i], false), wrap(many[i], true)] as [Texture, Texture];
    const out: Painted = { near, far, color: both(0), slopes: both(1), rest: both(2), bytes: total, dispose: () => { for (const t of own) gl.deleteTexture(t); } };

    const board = new WebGLRenderTarget(PIECE, PIECE, { count: 4, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false });
    board.textures[0].colorSpace = SRGBColorSpace; board.textures[0].internalFormat = "SRGB8_ALPHA8"; board.textures[3].type = HalfFloatType;
    const packs = [[PIECE / 8, 1], [PIECE / 4, 2]].map(([w, count]) => { const t = new WebGLRenderTarget(w, PIECE / 4, { count, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter, format: RGBAIntegerFormat, type: UnsignedIntType, generateMipmaps: false }); for (const x of t.textures) x.internalFormat = "RGBA32UI"; return t; });
    const alone = (m: RawShaderMaterial) => { const s = new Scene(), q = new Mesh(this.sheet, m); q.frustumCulled = false; s.add(q); return s; };
    const packings = [alone(this.packer(PACK_COLOR, { uColor: { value: board.textures[0] } })), alone(this.packer(PACK_REST, { uShape: { value: board.textures[1] }, uSurface: { value: board.textures[2] }, uRelief: { value: board.textures[3] }, uWide: forArray }))];
    // The card copies the blocks from what it painted into the texture. Waiting a picture between the two keeps the page from stalling.
    const later: (() => void)[] = [];

    const piece = (v: View, level: number, layer: number, x: number, y: number) => {
      const n = v.pixels >> level, w = Math.min(PIECE, n - x), h = Math.min(PIECE, n - y), metres = v.size / n, r = this.renderer;
      const [x0, z0] = [v.mid[0] - v.size / 2 + x * metres, v.mid[1] - v.size / 2 + y * metres];
      this.tile.value.set(x0, z0, w * metres, h * metres);
      this.slopes.value = metres < 0.3; forArray.value = layer >= 0;
      for (const l of this.lays) l.mesh.visible = overlaps(l.area, x0, z0, x0 + w * metres, z0 + h * metres);
      const was = { target: r.getRenderTarget(), auto: r.autoClear, color: r.getClearColor(new Color()), alpha: r.getClearAlpha() };
      r.autoClear = false;
      board.viewport.set(0, 0, w, h); r.setRenderTarget(board); r.setClearColor(0, 0); r.clear(true, false, false); r.render(this.scene, this.camera);
      const pbo: { buffer: WebGLBuffer; to: number; size: number }[] = [];
      packs.forEach((p, i) => {
        const bw = Math.ceil(w / (i ? 4 : 8)), bh = h / 4;
        p.viewport.set(0, 0, bw, bh); r.setRenderTarget(p); r.render(packings[i], this.camera);
        p.textures.forEach((_, k) => {
          const buffer = gl.createBuffer()!;
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer); gl.bufferData(gl.PIXEL_PACK_BUFFER, bw * bh * 16, gl.STREAM_COPY);
          gl.readBuffer(gl.COLOR_ATTACHMENT0 + k); gl.readPixels(0, 0, bw, bh, gl.RGBA_INTEGER, gl.UNSIGNED_INT, 0);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          pbo.push({ buffer, to: i ? 1 + k : 0, size: bw * bh * 16 });
        });
        gl.readBuffer(gl.COLOR_ATTACHMENT0);
      });
      r.setRenderTarget(was.target); r.autoClear = was.auto; r.setClearColor(was.color, was.alpha);
      later.push(() => {
        for (const p of pbo) {
          gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, p.buffer);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          if (layer < 0) { gl.bindTexture(gl.TEXTURE_2D, one[p.to]); gl.compressedTexSubImage2D(gl.TEXTURE_2D, level, x, y, w, h, kinds[p.to], p.size, 0); }
          else { gl.bindTexture(gl.TEXTURE_2D_ARRAY, many[p.to]); gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, x, y, layer, w, h, 1, wideKinds[p.to], p.size, 0); }
          gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null); gl.deleteBuffer(p.buffer);
        }
        r.resetState();
      });
    };

    const t1 = performance.now(), frame = () => new Promise<void>((ok) => { requestAnimationFrame(() => ok()); });
    const jobs = [...far.map((v, i) => ({ v, layer: i })).reverse(), { v: near, layer: -1 }];
    let done = 0, budget = 0;
    for (const { v, layer } of jobs) {
      for (let level = 0; level < levels(v.pixels); level++) for (let y = 0; y < v.pixels >> level; y += PIECE) for (let x = 0; x < v.pixels >> level; x += PIECE) {
        piece(v, level, layer, x, y);
        budget += Math.min(PIECE, v.pixels >> level) ** 2;
        if (budget > 5 * PIECE * PIECE) { budget = 0; await frame(); for (const l of later.splice(0)) l(); if (this.stop) break; }
      }
      await frame(); for (const l of later.splice(0)) l();
      if (this.stop) break;
      shown(out, ++done);
    }
    board.dispose(); for (const p of packs) p.dispose();
    this.took.painting = performance.now() - t1;
    if (this.stop) { out.dispose(); return null; }
    return out;
  }

  /** Lets go of every source texture. The painted land stays. */
  dispose() { this.stop = true; for (const m of this.made) m.dispose(); this.made = []; this.lays = []; this.scene.clear(); this.paints.dispose(); }
}
