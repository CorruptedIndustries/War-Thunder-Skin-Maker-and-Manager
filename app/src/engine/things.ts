import { AROUND } from "./tone.ts";
import {
  AddEquation, BufferAttribute, BufferGeometry, Color, CompressedTexture, CustomBlending, Data3DTexture, DataTexture, DoubleSide, DstColorFactor, FrontSide, LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshBasicMaterial, MeshDepthMaterial,
  MeshStandardMaterial, NearestFilter, NoColorSpace, RED_GREEN_RGTC2_Format, RED_RGTC1_Format, RepeatWrapping, RGBADepthPacking, RGFormat, SrcColorFactor, Texture, UnsignedByteType, Vector2, Vector3, Vector4, type IUniform, type Material,
} from "three";
import { bytes } from "../api.ts";
import { BLOCKS, stock } from "./textures.ts";

/**
 * The game's buildings, trees, ground equipment and weapons, drawn the way the game mixes their materials. Everything is read from the
 * player's install. A `Shelf` owns what it loaded and gives all of it back with `dispose`.
 */

type RawSet = { class: string; textures: string[]; params: Record<string, number[]>; vertices: number; indices: number; position: number; norm: number; uv: number; more: [number, number] | null; index: number };
type RawThing = { name: string; min: number[]; max: number[]; sets: RawSet[] };
/** `solid` covers what is behind it; the others lie on it and are drawn after. `depth` is for shadows of things with holes, like leaves. */
export type Piece = { geometry: BufferGeometry; material: Material; solid: boolean; depth: Material | null; tint: boolean };
export type Thing = { name: string; min: Vector3; max: Vector3; pieces: Piece[]; triangles: number };
export type Item = { name: string; detail: number;
  /** The widest its textures may be. */
  size: number;
  /** Parts to leave out. */
  hide?: string[] };
export const itemKey = (i: { name: string; detail: number; hide?: string[] }) => `${i.name}@${i.detail}${i.hide?.length ? `-${i.hide.join()}` : ""}`;

const FORMATS = { ...BLOCKS, ATI1: RED_RGTC1_Format, ATI2: RED_GREEN_RGTC2_Format } as typeof BLOCKS;

// ---- shared by everything ------------------------------------------------------------------------------------------

/** With all its smaller sizes, because these are seen from far away. */
function unpack(b: ArrayBuffer, from: number, length: number): Texture | null {
  if (length < 16) return null;
  const d = new DataView(b, from, length), w = d.getUint32(0, true), h = d.getUint32(4, true), code = String.fromCharCode(...new Uint8Array(b, from + 8, 4)), n = Math.max(1, d.getUint32(12, true));
  let t: Texture;
  if (code === "RGBA") { t = new DataTexture(new Uint8Array(b, from + 16, w * h * 4), w, h); t.generateMipmaps = true; t.minFilter = LinearMipmapLinearFilter; t.userData.bytes = (w * h * 16) / 3; }
  else {
    if (!FORMATS[code]) return null;
    const mips: { data: Uint8Array; width: number; height: number }[] = [];
    let at = 16;
    for (let i = 0; i < n; i++) {
      const mw = Math.max(1, w >> i), mh = Math.max(1, h >> i), len = Math.ceil(mw / 4) * Math.ceil(mh / 4) * (code === "DXT1" || code === "ATI1" ? 8 : 16);
      if (at + len > length) break;
      mips.push({ data: new Uint8Array(b, from + at, len), width: mw, height: mh });
      at += len;
    }
    t = new CompressedTexture(mips, w, h, FORMATS[code]);
    t.userData.bytes = at - 16;
    // A chain that stops early is not complete for the graphics card, unless it is told where it ends; three.js tells it.
    t.minFilter = mips.length > 1 ? LinearMipmapLinearFilter : LinearFilter;
  }
  t.colorSpace = NoColorSpace; t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Where paint is worn and moss grows: the same volume the game makes for itself. Even until it arrives. */
const NOISE: IUniform<Data3DTexture> = { value: cube(new Uint8Array([128, 128]), 1) };
function cube(px: Uint8Array, side: number) {
  const t = new Data3DTexture(px, side, side, side);
  t.format = RGFormat; t.type = UnsignedByteType; t.minFilter = t.magFilter = LinearFilter; t.wrapS = t.wrapT = t.wrapR = RepeatWrapping; t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
let clouds: Promise<void> | null = null;
const worn = () => (clouds ??= bytes("noise").then((b) => { NOISE.value = cube(new Uint8Array(b), Math.round(Math.cbrt(b.byteLength / 2))); }).catch((e) => console.info("The scene is drawn without wear.", e)));

const dot = (...px: number[]) => { const t = new DataTexture(new Uint8Array(px), 1, 1); t.needsUpdate = true; return t; };
/** Middle grey, a surface without bumps, and white. */
const GREY = dot(128, 128, 128, 255), EVEN = dot(60, 128, 0, 128), WHITE = dot(255, 255, 255, 255);

/** The table of colours the game paints its props from: a row for each kind of paint, a column for each thing. */
const PAINTS: IUniform<Texture> = { value: GREY };
let palette: Promise<void> | null = null;
const paints = () => (palette ??= stock("assets_color_global_tex_palette").then((t) => { t.minFilter = t.magFilter = NearestFilter; t.needsUpdate = true; PAINTS.value = t; }).catch((e) => console.info("The scene is drawn without its paint.", e)));

// ---- how light reaches the inside of a building --------------------------------------------------------------------

/** From the scene into the open hangar's own axes; its doors are on its +x side. */
export const ROOF: IUniform<Matrix4> = { value: new Matrix4().makeTranslation(0, 1e4, 0) };
/** Half its length, half its width, the height of its walls and of the top of its roof. */
export const ROOM: IUniform<Vector4> = { value: new Vector4(43, 34.7, 12, 24) };
/** Little daylight reaches the inside of a building, and less the deeper it is. No shadow map is large enough to say so. */
export const INDOORS = `uniform mat4 uRoof; uniform vec4 uRoom;
  float daylight(vec3 p) { vec3 h = (uRoof * vec4(p, 1.)).xyz; float deep = uRoom.x - 2. - h.x, top = mix(uRoom.w, uRoom.z, pow(clamp(abs(h.z) / uRoom.y, 0., 1.), 2.));
    return deep > 0. && h.x > -uRoom.x && abs(h.z) < uRoom.y && h.y < top && h.y > -1. ? mix(.16, .85, exp(-deep / 9.)) : 1.; }
  /** The outside of the same building: it stands in its own shadow, so nothing bright lies before it to light it from below. */
  float beside(vec3 p) { vec3 h = (uRoof * vec4(p, 1.)).xyz; return abs(h.x) < uRoom.x + 3. && abs(h.z) < uRoom.y + 3. && h.y < uRoom.w + 3. && h.y > -1. ? .62 : 1.; }`;

// ---- materials -----------------------------------------------------------------------------------------------------

const COMMON = `${INDOORS}
  float level_(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
  vec3 lin(vec3 c) { return mix(pow((c + .055) / 1.055, vec3(2.4)), c / 12.92, vec3(lessThanEqual(c, vec3(.04045)))); }
  vec3 bumps(vec4 n) { vec2 xy = n.ag * 2. - 1.; return vec3(xy, sqrt(max(0., 1. - dot(xy, xy)))); }
  mat3 frame(vec3 N, vec3 p, vec2 uv) {
    vec3 a = dFdx(p), b = dFdy(p); vec2 s = dFdx(uv), t = dFdy(uv);
    vec3 q = cross(b, N), r = cross(N, a); vec3 T = q * s.x + r * t.x, B = q * s.y + r * t.y;
    float k = max(dot(T, T), dot(B, B)); return k > 0. ? mat3(T * inversesqrt(k), B * inversesqrt(k), N) : mat3(vec3(0.), vec3(0.), N);
  }
  // Two or three layers over each other: the one that stands highest shows.
  vec3 highest(vec3 w, vec3 tall) { w = tall * w + w * 1e-4; w /= w.x + w.y + w.z; w = pow(w, vec3(16.)); w = max(w - 2e-10, 0.); return w / (w.x + w.y + w.z); }`;

const VARY = "varying vec3 vSpot; varying vec2 vRise; flat varying vec3 vPaint; flat varying vec3 vOwn; varying vec2 vUv1, vUv2;";
/** Places are in the map's own metres here: the group above carries the matrix that puts the aircraft's stand in the middle. */
const VERTEX = `
  vec4 spot = vec4(transformed, 1.); vec3 here = vec3(0.);
  #ifdef USE_INSTANCING
    spot = instanceMatrix * spot; here = instanceMatrix[3].xyz;
  #endif
  vSpot = spot.xyz; vRise = vec2(position.y, spot.y - here.y); vOwn = here; vPaint = vec3(1.);
  #ifdef MASKED
    vUv1 = uv1; vUv2 = uv2;
  #endif
  #ifndef BARE
    { vec3 g = vec3(here.x, here.y, -here.z); vec2 f = floor(g.xz); ivec2 d = textureSize(tPaint, 0);
      float u = dot(f.xyxy * vec4(1., 1.618, 2.7183, 3.1415) + f.xyxy * vec4(2.7813, 3.1415, 1.1, 1.618), vec4(1.));
      if (uPaint.y <= 1.0001) u += g.y * 100.;
      u = (floor(fract(u) * 8192.) + .5) / 8192. * .5 + uPaint.z * .5;
      vec3 c = texelFetch(tPaint, ivec2(int(u * float(d.x)), int(uPaint.x) % d.y), 0).rgb;
      vPaint = mix(pow((c + .055) / 1.055, vec3(2.4)), c / 12.92, vec3(lessThanEqual(c, vec3(.04045)))) * 4.59479; }
  #endif`;

/** What each kind of material does before the light: fills `diffuseColor` and `surf_` (smoothness, normal up, metal, normal sideways). */
const SURFACE = `
  vec2 bumpUv = vUv;
  #if defined(LAYERS)
    vec2 q0 = vUv * uTile.x, q1 = vUv * uTile.y, q2 = vUv * uTile.z;
    vec4 a = texture2D(t0, q0), b = vec4(0.), c = vec4(0.); vec4 inv = uInvert;
    // A layer it does not have stands at height nought.
    b = texture2D(t1, q1) * uHas.x; c = texture2D(t2, q2) * uHas.y; inv.yz *= uHas;
    vec3 game = vec3(vSpot.x, vSpot.y, -vSpot.z);
    vec2 r = texture(tNoise, game * uGamma.w * .25).rg * clamp(clamp((uLocal > .5 ? vRise.x : vRise.y) * .5, 0., 1.) + inv.w, 0., 1.);
    float sum = r.x + r.y; vec3 w = vec3(sum > 1. ? r / sum : r, clamp(1. - sum, 0., 1.));
    w.y = mix(w.y, max(dot(uFacing.xyz * vec3(1., 1., -1.), inverseTransformDirection(normal, viewMatrix)), 0.), uFacing.w);
    w = pow(max(w, vec3(1e-4)), uGamma.xyz);
    vec3 tall = vec3(a.a, b.a, c.a); w = highest(w, mix(tall, 1. - tall, inv.xyz));
    vec3 ca = lin(a.rgb), cb = lin(b.rgb), cc = lin(c.rgb);
    #ifndef BARE
      vec3 k = uDetail.xyz * clamp((vec3(level_(ca), level_(cb), level_(cc)) - uBlack.xyz) / (uWhite.xyz - uBlack.xyz), 0., 1.);
      ca = max(mix(ca, ca * vPaint, k.x), 0.); cb = max(mix(cb, cb * vPaint, k.y), 0.); cc = max(mix(cc, cc * vPaint, k.z), 0.);
    #endif
    diffuseColor.rgb = ca * w.x + cb * w.y + cc * w.z;
    surf_ = texture2D(n0, q0) * w.x + texture2D(n1, q1) * w.y * uHas.x + texture2D(n2, q2) * w.z * uHas.y;
  #elif defined(MASKED)
    // Its own moss, dirt or rust for every one of them, by where it stands.
    vec3 o = vec3(vOwn.x, vOwn.y, -vOwn.z); vec2 z_ = o.xz + o.y;
    vec2 f = floor(vec2(dot(z_, vec2(2.7883, 3.1415)), dot(z_, vec2(2.4135, 1.61428))));
    vec2 rnd = fract(f.xx * vec2(2.7883, 3.1415) + f.yy * vec2(2.4135, 1.61428)) + fract(f.yy * vec2(2.7883, 3.1415) + f.xx * vec2(2.4135, 1.61428));
    vec4 a = texture2D(t0, vUv1); float m = texture2D(tMask, vUv1 * uMask.xy + rnd).g;
    vec2 q1 = vUv2 * uTile.xy, q2 = vUv2 * uTile.zw + rnd * uMask.zw;
    vec4 b = texture2D(t1, q1), c = texture2D(t2, q2);
    #ifdef CUT
      if (b.a < uCut) discard;
    #endif
    float w1 = pow(max(m, 1e-4), fract(rnd.x * 11.1 + rnd.y * 13.39) * (uGamma.y - uGamma.x) + uGamma.x) * a.a, up = inverseTransformDirection(normal, viewMatrix).y, over = c.a;
    if (uTop.w > .5) over *= clamp((up - uTop.x) / (uTop.y - uTop.x + .01), 0., 1.);
    float w2 = highest(vec3(1. - w1, w1, 0.), vec3(b.a, over, 0.)).y;
    vec3 ca = lin(a.rgb), cb = lin(b.rgb), cc = lin(c.rgb);
    if (uTop.w > .5) ca = mix(ca, vec3(.2176), w2 * (1. - uTop.z));
    #ifndef BARE
      cb = max(mix(cb, cb * vPaint, uDetail.x), 0.); cc = max(mix(cc, cc * vPaint, uDetail.y), 0.);
    #endif
    diffuseColor.rgb = ca * mix(cb, cc, w2) * 4.59479;
    surf_ = mix(texture2D(n1, q1), texture2D(n2, q2), w2); bumpUv = q1;
  #else
    vec4 a = texture2D(t0, vUv); float whole = a.a;
    #ifdef MASK
      whole = texture2D(tMask, vUv).r;
    #endif
    #ifdef CUT
      if (whole < uCut) discard;
    #endif
    diffuseColor.rgb = lin(a.rgb);
    #ifndef BARE
      diffuseColor.rgb = max(mix(diffuseColor.rgb, diffuseColor.rgb * vPaint, uDetail.x), 0.);
    #endif
    #ifdef SOFT
      diffuseColor.a = pow(max(whole, 1e-4), uFade);
    #endif
    surf_ = texture2D(n0, vUv);
    #ifdef CHROME
      surf_.b = 1. - (1. - surf_.b) * (1. - surf_.b);
    #endif
  #endif
  #ifdef USE_COLOR
    diffuseColor.rgb *= vColor.rgb;
  #endif
  // Paint can be stronger than white; nothing reflects more than it gets.
  diffuseColor.rgb = min(diffuseColor.rgb, 1.);
  ${AROUND}`;

type Uniforms = Record<string, IUniform>;

/** Light that goes through a leaf: what falls on its far side shows on this one, yellower. A thin leaf is also lit a little whichever way it is turned. */
const GLOW = (share: string) => `
  #if NUM_DIR_LIGHTS > 0
    { float toward = dot(normal, directionalLights[0].direction), through = max(-toward, 0.) * .8 + .22 * (1. - abs(toward));
      reflectedLight.directDiffuse += through * ${share} * directionalLights[0].color * BRDF_Lambert(material.diffuseColor) * vec3(1., 1., .45); }
  #endif`;
const THROUGH = `
  #ifdef LEAF${GLOW("1.")}
  #endif`;

function lit(u: Uniforms, defines: Record<string, string>, options: ConstructorParameters<typeof MeshStandardMaterial>[0] = {}) {
  const m = new MeshStandardMaterial({ roughness: 1, metalness: 0, ...options }), key = `thing-${Object.keys(defines).sort().join()}`;
  m.defines = { USE_UV: "", ...defines };
  m.customProgramCacheKey = () => key;
  m.userData.uniforms = u;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { uRoof: ROOF, uRoom: ROOM, tPaint: PAINTS });
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\nuniform highp sampler2D tPaint; uniform vec3 uPaint; ${"MASKED" in defines ? "attribute vec2 uv1, uv2;" : ""} ${VARY}`).replace("#include <project_vertex>", `#include <project_vertex>${VERTEX}`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
      ${VARY} uniform sampler2D t0, n0, t1, n1, t2, n2, tMask; uniform highp sampler3D tNoise; uniform vec4 uTile, uInvert, uGamma, uDetail, uBlack, uWhite, uFacing, uMask, uTop; uniform vec3 uGlow; uniform vec2 uHas; uniform float uCut, uFade, uLocal; vec4 surf_; ${COMMON}`)
      // Which way the surface looks decides some of the mixing, so its normal comes first.
      .replace("#include <map_fragment>", "")
      .replace("#include <roughnessmap_fragment>", "").replace("#include <metalnessmap_fragment>", "")
      .replace("#include <normal_fragment_begin>", `#include <normal_fragment_begin>\n${SURFACE}\nfloat roughnessFactor = 1. - surf_.r, metalnessFactor = clamp(surf_.b, 0., 1.);`)
      .replace("#include <normal_fragment_maps>", "normal = normalize(frame(normal, -vViewPosition, bumpUv) * bumps(surf_));")
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance = diffuseColor.rgb * uGlow;")
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>${THROUGH}\nreflectedLight.indirectDiffuse *= beside(vSpot);`)
      .replace("#include <opaque_fragment>", "outgoingLight *= daylight(vSpot);\n#include <opaque_fragment>");
  };
  return m;
}

/** Shadows of leaves, grids and signs have their holes too. */
function holes(u: Uniforms, mask: boolean) {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
  m.defines = { USE_UV: "", ...(mask ? { MASK: "" } : {}) };
  m.customProgramCacheKey = () => `thing-holes-${mask}`;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D t0, tMask; uniform float uCut;").replace("#include <map_fragment>", `
      #ifdef MASK
        if (texture2D(tMask, vUv).r < uCut) discard;
      #else
        if (texture2D(t0, vUv).a < uCut) discard;
      #endif`);
  };
  return m;
}

const SIDES = [[1, 0], [0.7071, 0.7071], [0, 1], [-0.7071, 0.7071], [-1, 0], [-0.7071, -0.7071], [0, -1], [0.7071, -0.7071]];

/** A far tree: one of eight pictures of it, always facing the camera, lit by the directions stored with it. */
function flat(p: Record<string, number[]>, tex: IUniform[]) {
  const nine = (v: number[] | undefined) => Array.from({ length: 9 }, (_, i) => new Vector4(...((v ?? []).slice(i * 4, i * 4 + 4) as [number, number, number, number])));
  const u: Uniforms = { t0: tex[0], n0: tex[1], tMask: tex[2], uAt: { value: nine(p.tm) }, uEdge: { value: nine(p.lines) }, uSize: { value: new Vector3(p.scale?.[0] ?? 1, p.scale?.[1] ?? 1, p.middle?.[0] ?? 0) } };
  const m = new MeshStandardMaterial({ roughness: 1, metalness: 0, side: DoubleSide });
  m.customProgramCacheKey = () => "thing-flat";
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>
      uniform vec4 uAt[9], uEdge[9]; uniform vec3 uSize; varying vec2 vAt; varying vec2 vEdge; flat varying mat3 vTurn;`)
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0., 1., 0.);")
      .replace("#include <defaultnormal_vertex>", "vec3 transformedNormal = normalMatrix * objectNormal;")
      .replace("#include <project_vertex>", `
        float size = length(instanceMatrix[1].xyz); vec3 X = instanceMatrix[0].xyz / size, Z = instanceMatrix[2].xyz / size;
        vec3 mid = instanceMatrix[3].xyz + vec3(0., uSize.z * size, 0.), eye = (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz, to = normalize(eye - mid);
        // Pictures were taken in the game's left-handed axes.
        vec2 look = -vec2(dot(to, X), -dot(to, Z)); int best = 0; float most = -2.;
        const vec2 SIDE[8] = vec2[8](${SIDES.map((d) => `vec2(${d.map((v) => v.toFixed(4)).join()})`).join()});
        for (int i = 0; i < 8; i++) { float d = dot(SIDE[i], look); if (d > most) { most = d; best = i; } }
        if (to.y > .8) best = 8;
        vec3 right = normalize(vec3(to.z, 0., -to.x) + vec3(1e-5, 0., 0.)), up = normalize(mix(vec3(0., 1., 0.), cross(to, right), to.y * to.y));
        vec2 q = (position.xy * vec2(1., -1.)) * .5 + .5; vAt = uAt[best].xy * q + uAt[best].zw;
        vec4 e = uEdge[best]; float l = mix(e.x, e.y, vAt.y), r = mix(e.z, e.w, vAt.y); vEdge = vec2(vAt.x - l, r - vAt.x);
        vTurn = mat3(viewMatrix * modelMatrix) * mat3(X, vec3(0., 1., 0.), -Z);
        vec4 mvPosition = viewMatrix * modelMatrix * vec4(mid + (right * position.x * uSize.x + up * position.y * uSize.y) * size, 1.);
        gl_Position = projectionMatrix * mvPosition;`)
      .replace("#include <worldpos_vertex>", "vec4 worldPosition = modelMatrix * vec4(mid + (right * position.x * uSize.x + up * position.y * uSize.y) * size, 1.);");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
      uniform sampler2D t0, n0, tMask; varying vec2 vAt; varying vec2 vEdge; flat varying mat3 vTurn; vec4 pic;`)
      .replace("#include <map_fragment>", `if (vEdge.x < 0. || vEdge.y < 0. || vAt.y < 0. || vAt.y > 1.) discard;
        pic = texture2D(t0, vAt); if (pic.a < .42) discard;
        diffuseColor.rgb = pow((pic.rgb + .055) / 1.055, vec3(2.4)); ${AROUND}`)
      .replace("#include <normal_fragment_begin>", "vec4 way = texture2D(n0, vAt); vec3 normal = normalize(vTurn * (way.xyz * 2. - 1.)), nonPerturbedNormal = normal;")
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        ${GLOW("way.a")}`)
      .replace("#include <aomap_fragment>", "{ float shade = texture2D(tMask, vAt).r; reflectedLight.indirectDiffuse *= shade; reflectedLight.directDiffuse *= mix(1., shade, .5); }");
  };
  return m;
}

/** Grey that darkens and grey that lightens what is under it: dirt, leaks, shadows in corners. */
function doubled(map: IUniform<Texture>, p: Record<string, number[]>) {
  const m = new MeshBasicMaterial({ transparent: true, depthWrite: false, blending: CustomBlending, blendEquation: AddEquation, blendSrc: DstColorFactor, blendDst: SrcColorFactor, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false, fog: false });
  const how = { value: four(p.intensity, [1, 0, 1, 0]) };
  m.defines = { USE_UV: "" };
  m.customProgramCacheKey = () => "thing-double";
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { t0: map, uHow: how });
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D t0; uniform vec4 uHow;").replace("#include <opaque_fragment>", `
      vec3 c = texture2D(t0, vUv).rgb; float l = dot(c, vec3(.2126, .7152, .0722));
      c = l < uHow.y || l > uHow.z ? vec3(.5) : (mix(c, vec3(l), uHow.w) - .5) * uHow.x + .5;
      gl_FragColor = vec4(clamp(c, 0., 1.), 1.);`).replace("#include <colorspace_fragment>", "");
  };
  return m;
}

const four = (v: number[] | undefined, other: number[]) => new Vector4(...((v ? [0, 1, 2, 3].map((i) => v[i] ?? other[i]) : other) as [number, number, number, number]));
/** How strongly paint covers: values above one mean "whatever the height it stands at", and the rest is the strength. */
const strength = (v: number) => (v > 1 ? v - 1 : v);

// ---- what has been loaded ------------------------------------------------------------------------------------------

export class Shelf {
  private textures = new Map<string, { slot: IUniform<Texture>; size: number; made: Promise<void> }>();
  private materials = new Map<string, Omit<Piece, "geometry">>();
  private geometries: BufferGeometry[] = [];
  private kept = new Map<string, Promise<Thing | null>>();
  private quad: BufferGeometry | null = null;
  private gone = false;
  /** Bytes on the graphics card. */
  memory = { textures: 0, geometry: 0 };

  /** A place for a texture, filled when it arrives. Asked for again at a larger size, it is loaded again at that size. */
  private texture(name: string, size: number, empty: Texture): { slot: IUniform<Texture>; made: Promise<void> } {
    if (!name) return { slot: { value: empty }, made: Promise.resolve() };
    const had = this.textures.get(name);
    if (had && had.size >= size) return had;
    const e = had ?? { slot: { value: empty }, size, made: Promise.resolve() };
    e.size = size;
    e.made = this.fetch(name, size).then((t) => {
      if (!t || this.gone || e.size !== size) { t?.dispose(); return; }
      const old = e.slot.value;
      if (old !== empty) { this.memory.textures -= old.userData.bytes ?? 0; old.dispose(); }
      e.slot.value = t;
      this.memory.textures += t.userData.bytes ?? 0;
    }).catch((x) => console.info(name, x));
    this.textures.set(name, e);
    return e;
  }

  private queue: { name: string; size: number; done: (t: Texture | null) => void }[] = [];
  /** Everything asked for in one go travels together: hundreds of small requests cost more than what is in them. */
  private fetch(name: string, size: number) {
    return new Promise<Texture | null>((done) => {
      if (this.queue.push({ name, size, done }) === 1) setTimeout(() => {
        const all = this.queue; this.queue = [];
        // Large ones by the dozen, or one answer would grow to hundreds of megabytes.
        for (let at = 0; at < all.length; at += 24) {
          const some = all.slice(at, at + 24);
          bytes("surfaces", { items: some.map((q) => [q.name, q.size]) }).then((b) => {
            const d = new DataView(b), n = d.getUint32(0, true);
            let from = 4 + n * 4;
            some.forEach((q, i) => { const long = i < n ? d.getUint32(4 + i * 4, true) : 0, t = unpack(b, from, long); if (!t) console.info("no texture", q.name); q.done(t); from += long; });
          }).catch((e) => { console.info("textures", e); some.forEach((q) => q.done(null)); });
        }
      }, 0);
    });
  }

  private make(s: RawSet, size: number): { piece: Omit<Piece, "geometry">; ready: Promise<unknown> } {
    const p = s.params, T = s.textures, waits: Promise<unknown>[] = [], on = (k: string) => (p[k]?.[0] ?? 0) > 0, num = (k: string, other: number) => p[k]?.[0] ?? other;
    const get = (i: number, empty: Texture) => { const t = this.texture(T[i] ?? "", size, empty); waits.push(t.made); return t.slot; };
    const known = this.materials.get(this.key(s)), done = (piece: Omit<Piece, "geometry">) => { this.materials.set(this.key(s), piece); return { piece, ready: Promise.all(waits) }; };
    if (known) { T.forEach((n, i) => { if (n && !/_pivot_(pos|dir)$/.test(n)) get(i, GREY); }); return { piece: known, ready: Promise.all(waits) }; }
    if (s.class === "rendinst_baked_impostor") return done({ material: flat(p, [get(0, GREY), get(1, GREY), get(2, WHITE)]), solid: true, depth: null, tint: true });
    if (/modulate2x/.test(s.class)) return done({ material: doubled(get(0, GREY), p), solid: false, depth: null, tint: false });
    if (/interior_mapping/.test(s.class)) return done({ material: new MeshStandardMaterial({ color: "#11161a", roughness: 0.12, metalness: 0.4 }), solid: true, depth: null, tint: false });
    const glass = /glass/.test(s.class), layers = s.class.includes("perlin_layered"), masked = !layers && s.class.includes("layered") && !!s.more, tree = s.class.includes("tree"), decal = /decal/.test(s.class), glow = /emissive/.test(s.class), chrome = /masked_chrome/.test(s.class);
    const cut = num("atest", 0) > 0 || (tree && !!T[1]), mask = tree && !!T[1], row = layers ? p.paint_details?.[3] : num("use_painting", 0) > 0 ? p.painting_line?.[0] : undefined, painted = row !== undefined && (!layers || !!p.paint_details), use = num("use_painting", 1);
    if (painted) waits.push(paints());
    if (layers) waits.push(worn());
    const g = p.emission_color ?? p.emissive_color, power = num("emission_strength", 1) * (on("emission_only_at_night") || on("nightly") ? 0 : 1), glowing = glow && !/anim/.test(s.class) ? new Vector3(g?.[0] ?? 1, g?.[1] ?? 1, g?.[2] ?? 1).multiplyScalar(power) : new Vector3();
    const u: Uniforms = {
      t0: get(0, GREY), n0: get(2, EVEN), t1: layers || masked ? get(3, GREY) : { value: GREY }, n1: layers || masked ? get(4, EVEN) : { value: EVEN }, t2: layers || masked ? get(5, GREY) : { value: GREY }, n2: layers || masked ? get(6, EVEN) : { value: EVEN }, tMask: mask || masked ? get(1, WHITE) : { value: WHITE }, tNoise: NOISE,
      uTile: { value: masked ? new Vector4(num("detail1_tile_u", 1), num("detail1_tile_v", 1), num("detail2_tile_u", 1), num("detail2_tile_v", 1)) : four(p.details_tile, [1, 1, 1, 0]) },
      uMask: { value: new Vector4(num("mask_tile_u", 1), num("mask_tile_v", 1), num("detail2_scroll_u", 1), num("detail2_scroll_v", 1)) }, uTop: { value: new Vector4(num("top_projection_from", 0), num("top_projection_to", 0), num("top_projection_detail2_modulate", 1), num("top_projection", 0)) },
      uInvert: { value: four(p.invert_heights, [0, 0, 0, 0]) }, uGamma: { value: masked ? new Vector4(num("mask_gamma_start", 0.5), num("mask_gamma_end", 2), 0, 0) : four(p.mask_gamma, [1, 1, 1, 0.25]) }, uFacing: { value: four(p.mask_by_normal, [0, 1, 0, 0]) }, uLocal: { value: num("use_local_transform_for_details", 0) },
      uDetail: { value: !painted ? new Vector4() : layers ? four(p.paint_details, [0, 0, 0, 0]) : new Vector4(strength(use), strength(use) * num("detail2_colored", 0), 0, 0) }, uBlack: { value: four(p.paint_points_black, [0, 0, 0, 0]) }, uWhite: { value: four(p.paint_points_white, [1e-5, 1e-5, 1e-5, 1e-5]) },
      uHas: { value: new Vector2(T[3] ? 1 : 0, T[5] ? 1 : 0) },
      // Row in the table of paints; how the column is chosen; which half of the table.
      uPaint: { value: new Vector3(row ?? 0, layers ? 1 : use, num("palette_index", 1)) }, uCut: { value: tree ? 0.42 : 0.5 }, uFade: { value: num("gamma_mask", 1) }, uGlow: { value: glowing },
    };
    const defines: Record<string, string> = { ...(layers ? { LAYERS: "" } : {}), ...(masked ? { MASKED: "" } : {}), ...(tree || decal || glass || chrome ? { BARE: "" } : {}), ...(cut ? { CUT: "" } : {}), ...(mask ? { MASK: "", LEAF: "" } : {}), ...(decal ? { SOFT: "" } : {}), ...(chrome ? { CHROME: "" } : {}) };
    const over = decal ? { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 } : glass ? { transparent: true, opacity: Math.min(0.85, Math.max(0.35, num("opacity", 0.5))), depthWrite: false } : {};
    const m = lit(u, defines, { side: tree || on("real_two_sided") || cut || glass ? DoubleSide : FrontSide, ...over });
    return done({ material: m, solid: !decal && !glass, depth: cut && !masked ? holes(u, mask) : null, tint: tree });
  }
  private key(s: RawSet) { return `${s.class}|${s.textures.join()}|${JSON.stringify(s.params)}|${!!s.more}`; }

  /** Everything asked for, each with its textures there. What the game no longer has is missing from the answer. */
  async load(items: Item[]): Promise<Map<string, Thing>> {
    const id = itemKey, fresh = items.filter((i, n) => !this.kept.has(id(i)) && items.findIndex((x) => id(x) === id(i)) === n);
    for (let at = 0; at < fresh.length; at += 24) {
      const part = fresh.slice(at, at + 24), all = bytes("things", { items: part.map((i) => [i.name, i.detail, i.hide ?? []]) });
      part.forEach((i, k) => this.kept.set(id(i), all.then((b) => this.build(b, k, i.size)).catch((e) => (console.info(i.name, e), null))));
    }
    const out = new Map<string, Thing>();
    await Promise.all(items.map(async (i) => { const t = await this.kept.get(id(i)); if (t?.pieces.length) out.set(id(i), t); }));
    return out;
  }

  private heads = new WeakMap<ArrayBuffer, RawThing[]>();
  private async build(b: ArrayBuffer, k: number, size: number): Promise<Thing | null> {
    const n = new DataView(b).getUint32(0, true), at = 4 + n;
    let head = this.heads.get(b);
    if (!head) this.heads.set(b, (head = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))) as RawThing[]));
    const t = head[k];
    if (!t || this.gone) return null;
    const pieces: Piece[] = [], waits: Promise<unknown>[] = [];
    let triangles = 0;
    for (const s of t.sets) {
      const m = this.make(s, size), f = (o: number, c: number) => new Float32Array(b.slice(at + o, at + o + c * 4));
      waits.push(m.ready);
      let g: BufferGeometry;
      if (s.class === "rendinst_baked_impostor") { g = this.square(); triangles += 2; } else {
        g = new BufferGeometry();
        g.setAttribute("position", new BufferAttribute(f(s.position, s.vertices * 3), 3));
        const way = f(s.norm, s.vertices * 3), small = new Int8Array(s.vertices * 4);
        for (let i = 0; i < s.vertices; i++) for (let c = 0; c < 3; c++) small[i * 4 + c] = Math.round(Math.max(-1, Math.min(1, way[i * 3 + c])) * 127);
        g.setAttribute("normal", new BufferAttribute(small, 4, true));
        g.setAttribute("uv", new BufferAttribute(f(s.uv, s.vertices * 2), 2));
        if (s.more) s.more.forEach((o, i) => g.setAttribute(`uv${i + 1}`, new BufferAttribute(f(o, s.vertices * 2), 2)));
        const index = new Uint32Array(b.slice(at + s.index, at + s.index + s.indices * 4));
        g.setIndex(new BufferAttribute(s.vertices < 65536 ? new Uint16Array(index) : index, 1));
        for (const a of Object.values(g.attributes)) this.memory.geometry += (a as BufferAttribute).array.byteLength;
        this.memory.geometry += g.index!.array.byteLength;
        this.geometries.push(g);
        triangles += s.indices / 3;
      }
      pieces.push({ geometry: g, ...m.piece });
    }
    // Decals lie on what is under them, so that has to be there first.
    pieces.sort((x, y) => Number(y.solid) - Number(x.solid));
    await Promise.all(waits);
    return { name: t.name, min: new Vector3(...t.min), max: new Vector3(...t.max), pieces, triangles };
  }

  private square() {
    if (this.quad) return this.quad;
    const g = (this.quad = new BufferGeometry());
    g.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.geometries.push(g);
    return g;
  }

  dispose() {
    this.gone = true;
    this.geometries.forEach((g) => g.dispose());
    for (const m of this.materials.values()) { m.material.dispose(); m.depth?.dispose(); }
    for (const t of this.textures.values()) if (![GREY, EVEN, WHITE].includes(t.slot.value as DataTexture)) t.slot.value.dispose();
    this.geometries = []; this.materials.clear(); this.textures.clear(); this.kept.clear();
    this.memory = { textures: 0, geometry: 0 };
  }
}

/** `0xAARRGGBB` as a factor for a linear colour; the middle of all four leaves it as it is. */
export function tint(v: number) { const a = (v >>> 24) / 255, f = (c: number) => ((c & 255) / 255 * 4 * a) ** 2.2; return new Color(f(v >>> 16), f(v >>> 8), f(v)); }
