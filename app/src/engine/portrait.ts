import {
  Box3, CompressedTexture, DataTexture, DirectionalLight, DoubleSide, HemisphereLight, LinearFilter, Mesh, MeshStandardMaterial, NeutralToneMapping, OrthographicCamera, RepeatWrapping, RGBAFormat,
  Scene, SRGBColorSpace, UnsignedByteType, Vector3, WebGLRenderer, type Texture,
} from "three";
import { bytes, type Replace } from "../api.ts";
import { readModel, type Model, type PartSet } from "./model.ts";
import { REPEAT, TANK } from "./surface.ts";
import { filesOf, OVER } from "./types.ts";
import { BLOCKS } from "./textures.ts";

/**
 * Small pictures of an aircraft in a skin, for lists. They have their own little renderer, so the large view never
 * notices, and use textures of a few hundred KB, so a picture takes a moment and not a loading bar.
 */
export const WIDE = 480, HIGH = 270;
const TEXTURE = 512;

function small(b: ArrayBuffer): Texture {
  const d = new DataView(b), w = d.getUint32(0, true), h = d.getUint32(4, true), code = String.fromCharCode(...new Uint8Array(b, 8, 4)), data = new Uint8Array(b, 16);
  const format = BLOCKS[code];
  const size = format ? Math.ceil(w / 4) * Math.ceil(h / 4) * (code === "DXT1" ? 8 : 16) : w * h * 4;
  const t = format ? new CompressedTexture([{ data: data.subarray(0, size), width: w, height: h }], w, h, format) : new DataTexture(data.subarray(0, size), w, h, RGBAFormat, UnsignedByteType);
  t.colorSpace = SRGBColorSpace; t.minFilter = t.magFilter = LinearFilter; t.wrapS = t.wrapT = RepeatWrapping; t.generateMipmaps = false; t.flipY = false; t.needsUpdate = true;
  return t;
}

let renderer: WebGLRenderer | null = null, resting = 0;
let kept: { name: string; model: Model } | null = null;
/** The aircraft's own textures stay while the same aircraft is drawn again in another skin. */
const own = new Map<string, Promise<Texture | null>>();

function forget() {
  for (const t of own.values()) void t.then((x) => x?.dispose());
  own.clear();
  kept?.model.sets.forEach((s) => s.geometry.dispose());
  kept = null;
}
/** Nothing of this stays in memory when no pictures are being made. */
function rest() {
  clearTimeout(resting);
  resting = window.setTimeout(() => { forget(); renderer?.dispose(); renderer?.forceContextLoss(); renderer = null; }, 15000);
}

const stock = (name: string, size: number) => {
  let t = own.get(name);
  if (!t) own.set(name, (t = bytes("surface", { name, size }).then(small).catch(() => null)));
  return t;
};

/** The large view keeps other things in the alpha of its pictures and tells three.js so for the whole page (`teach` in post.ts); here alpha is plain alpha. */
const PLAIN = "#ifdef OPAQUE\n  diffuseColor.a = 1.;\n#endif\n  gl_FragColor = vec4(outgoingLight, diffuseColor.a);";
function plainly(m: MeshStandardMaterial) { m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace("#include <opaque_fragment>", PLAIN); }; m.customProgramCacheKey = () => "portrait"; return m; }

/** A tank is three textures on top of each other; what they mean is told in `surface.ts`. Here the card has already turned them into light. */
function layered(m: MeshStandardMaterial, own: Texture, camo: Texture, over: Texture | null) {
  m.map = own;
  m.defines = { ...m.defines, ...(over ? { LAID: "" } : {}) };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uCamo: { value: camo }, uOver: { value: over } });
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 camo; varying vec2 vCamo;").replace("#include <uv_vertex>", `#include <uv_vertex>\nvCamo = (camo - .5) * ${REPEAT.toFixed(3)} + .5;`);
    s.fragmentShader = s.fragmentShader.replace("#include <opaque_fragment>", PLAIN).replace("#include <common>", `#include <common>\nuniform sampler2D uCamo; uniform sampler2D uOver; varying vec2 vCamo; ${TANK}`)
      .replace("#include <map_fragment>", `vec4 own = texture2D(map, vMapUv), laid = vec4(0.);
        #ifdef LAID
          laid = texture2D(uOver, vMapUv);
        #endif
        diffuseColor.rgb = mix(own.rgb, mix(texture2D(uCamo, vCamo).rgb, laid.rgb, laid.a) * corner(own.a), mix(own.a, 1., laid.a));`);
  };
  m.customProgramCacheKey = () => "portrait of a tank";
}

/** Without the parts this vehicle does not have. */
function worn(s: PartSet) {
  const shown = s.parts.filter((p) => !p.hidden);
  if (shown.length === s.parts.length) return s.geometry;
  const all = s.geometry.index!.array as Uint32Array, index: number[] = [];
  for (const p of shown) for (let i = p.start; i < p.start + p.count; i++) index.push(all[i]);
  return s.geometry.clone().setIndex(index);
}

/** From ahead and well above, where the most paint shows. */
const FROM = new Vector3(0.5, 0.74, 0.66).normalize();

export async function portrait(name: string, vehicle: string, skin: { id: string; map: Replace[]; live?: boolean } | null): Promise<Blob | null> {
  clearTimeout(resting);
  const key = `${name} ${vehicle}`;
  if (kept?.name !== key) { forget(); kept = { name: key, model: readModel(await bytes("mesh", { model: name, vehicle, detail: 1 })) }; }
  const { model } = kept, files = filesOf(skin?.map ?? []), brought: Texture[] = [], materials: MeshStandardMaterial[] = [];
  const scene = new Scene();
  scene.add(new HemisphereLight("#dfe8f5", "#4a4640", 1.9));
  const sun = new DirectionalLight("#fff3e2", 3.1); sun.position.set(0.2, 1, 0.9); scene.add(sun);
  const rim = new DirectionalLight("#cfe0ff", 1.1); rim.position.set(-0.8, 0.35, -0.7); scene.add(rim);

  const shown = model.sets.filter((s) => s.role !== "stores");
  await Promise.all(shown.map(async (s) => {
    const m = plainly(new MeshStandardMaterial({ roughness: 0.6, metalness: 0 }));
    materials.push(m);
    if (s.role === "glass") { m.color.set("#0a0e13"); m.transparent = true; m.opacity = 0.62; m.roughness = 0.15; }
    else if (s.role === "cockpit") m.color.set("#1a1c1f");
    else {
      const from = async (name: string) => {
        if (!files[name] || !skin) return null;
        const t = await bytes("skin_look", { id: skin.id, name: files[name], size: TEXTURE, live: skin.live }).then(small).catch(() => null);
        if (t) brought.push(t);
        return t;
      };
      const get = async (name: string, size: number) => (await from(name)) ?? (await stock(name, size)), size = s.role === "body" ? TEXTURE : 256;
      const tank = async (s: PartSet) => { const [own, camo, over] = await Promise.all([get(s.texture, size), get(s.camo!, 256), from(s.texture + OVER)]); if (own && camo) layered(m, own, camo, over); return own; };
      const map = s.camo ? await tank(s) : (await from(s.texture + OVER)) ?? (await get(s.texture, size));
      if (map) m.map = map; else m.color.set("#83878c");
      if (s.cutout) { m.alphaTest = 0.4; m.side = DoubleSide; }
    }
    scene.add(new Mesh(worn(s), m));
  }));

  // Fitted to the aircraft itself, not to a box around it.
  const eye = new OrthographicCamera(-1, 1, 1, -1, 0.1, 400), middle = new Vector3((model.min[0] + model.max[0]) / 2, (model.min[1] + model.max[1]) / 2, (model.min[2] + model.max[2]) / 2);
  eye.position.copy(middle).addScaledVector(FROM, 150); eye.lookAt(middle); eye.updateMatrixWorld();
  const seen = new Box3(), p = new Vector3();
  for (const s of shown) { const P = s.geometry.getAttribute("position"), I = s.geometry.index!, step = Math.max(1, Math.floor(I.count / 1500)); for (let i = 0; i < I.count; i += step) seen.expandByPoint(p.fromBufferAttribute(P, I.getX(i)).applyMatrix4(eye.matrixWorldInverse)); }
  const half = Math.max((seen.max.x - seen.min.x) / 2, ((seen.max.y - seen.min.y) / 2) * (WIDE / HIGH)) * 1.1, x = (seen.min.x + seen.max.x) / 2, y = (seen.min.y + seen.max.y) / 2, tall = half * (HIGH / WIDE);
  Object.assign(eye, { left: x - half, right: x + half, top: y + tall, bottom: y - tall }); eye.updateProjectionMatrix();

  renderer ??= new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setSize(WIDE, HIGH, false); renderer.toneMapping = NeutralToneMapping; renderer.setClearColor(0, 0);
  renderer.render(scene, eye);
  // Read in the same turn as it was drawn: the canvas is not kept.
  const done = new Promise<Blob | null>((ok) => renderer!.domElement.toBlob(ok, "image/webp", 0.86));
  brought.forEach((t) => t.dispose()); materials.forEach((m) => m.dispose());
  rest();
  return done;
}
