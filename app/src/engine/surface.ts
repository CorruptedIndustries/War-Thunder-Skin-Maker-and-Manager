import { CustomBlending, DoubleSide, MeshStandardMaterial, NormalBlending, OneFactor, OneMinusSrcAlphaFactor, ShaderChunk, SrcAlphaFactor, ZeroFactor, type Material, type Texture } from "three";
import type { PartSet } from "./model.ts";

/**
 * Paint and metal as the game lights them. Its aircraft use the shader `dynamic_masked_chrome_bump`; what each texture channel means and
 * the odd rules below were read in Dagor Engine's sources (see THIRD_PARTY.md) and checked against pictures of the game:
 *   colour texture  rgb paint, alpha only cuts holes, and only where the model says so
 *   `_n` texture    red smoothness, blue metal, alpha and green the slope of the surface along u and v
 * Roughness is one minus smoothness, metal is 1 - (1 - b)^2, bare paint mirrors 4 % like any varnish.
 */
const SHARED = `
  uniform sampler2D uSkin; uniform sampler2D uPacked; float paintLight = 1.;
  mat3 frame(vec3 N, vec3 p, vec2 uv) {
    vec3 a = dFdx(p), b = dFdy(p); vec2 s = dFdx(uv), t = dFdy(uv);
    vec3 q = cross(b, N), r = cross(N, a); vec3 T = q * s.x + r * t.x, B = q * s.y + r * t.y;
    float tt = dot(T, T), bb = dot(B, B); return mat3(tt > 1e-20 ? T * inversesqrt(tt) : vec3(0.), bb > 1e-20 ? B * inversesqrt(bb) : vec3(0.), N);
  }
  /** Burley's diffuse with the energy fix from Frostbite: rough paint is a little brighter at its edges and towards the light. */
  float chalk(float rough, float nv, float nl, float vh) {
    float f = .5 + 2. * vh * vh * rough - 1.; vec2 e = 1. - vec2(nv, nl), g = 1. + f * e * e * e * e * e;
    return g.x * g.y * ((.45 * rough - .475) * rough + 1.);
  }`;

const swap = (text: string, from: string, to: string) => { if (!text.includes(from)) console.warn("three's lighting code has changed:", from.slice(0, 50)); return text.replace(from, to); };
let pars = "";
/** three's own lighting with the game's diffuse, and with highlights held back on paint darker than charcoal: what is that dark is a crevice. */
function lighting() {
  if (pars) return pars;
  const chunk = ShaderChunk.lights_physical_pars_fragment;
  pars = swap(swap(chunk, "vec3 diffuseBRDF = BRDF_Lambert( material.diffuseContribution );", "vec3 diffuseBRDF = BRDF_Lambert( material.diffuseContribution ) * chalk( material.roughness, abs( dot( geometryNormal, geometryViewDir ) ), dotNL, dotVH );"),
    "reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;", "reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation * paintLight;");
  return pars;
}

/** Colour comes from the painter, the rest from the game's packed texture or from the painter's copy of it. */
export function skinMaterial(map: Texture, packed: Texture | null, set: PartSet) {
  const m = new MeshStandardMaterial({ metalness: 0, roughness: 0.6, side: DoubleSide, transparent: set.blend, depthWrite: !set.blend });
  if (set.blend) keepShare(m);
  const u = { uSkin: { value: map }, uPacked: { value: packed } };
  m.userData = u;
  m.defines = { USE_UV: "", ...(packed ? { HAS_PACKED: "" } : {}), ...(set.cutout ? { CUTOUT: "" } : {}), ...(set.blend ? { BLEND: "" } : {}) };
  m.customProgramCacheKey = () => "skin";
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\n${SHARED}`)
      .replace("#include <lights_physical_pars_fragment>", lighting())
      .replace("#include <map_fragment>", `vec4 texel = texture2D(uSkin, vUv); vec3 skin = texel.rgb;
        #ifdef CUTOUT
          if (texel.a < .5) discard;
        #endif
        #ifdef BLEND
          diffuseColor.a = texel.a;
        #endif
        diffuseColor.rgb = mix(pow((skin + .055) / 1.055, vec3(2.4)), skin / 12.92, vec3(lessThanEqual(skin, vec3(.04045))));
        float paintLum = dot(diffuseColor.rgb, vec3(.2126, .7152, .0722)); paintLight = min(1., paintLum * 25.) * .9 + .1;`)
      .replace("#include <roughnessmap_fragment>", `float roughnessFactor = roughness;
        #ifdef HAS_PACKED
          vec4 packed_ = texture2D(uPacked, vUv); roughnessFactor = 1. - packed_.r;
        #endif`)
      .replace("#include <metalnessmap_fragment>", `float metalnessFactor = metalness;
        #ifdef HAS_PACKED
          metalnessFactor = 1. - (1. - packed_.b) * (1. - packed_.b);
        #endif`)
      .replace("#include <normal_fragment_maps>", `
        #ifdef HAS_PACKED
          vec2 nxy = packed_.ag * 2. - 1.; vec3 tn = vec3(nxy, sqrt(max(0., 1. - dot(nxy, nxy))));
          normal = normalize(frame(normal, -vViewPosition, vUv) * tn);
        #endif`)
      // Painted black at the bottom of a hatch: no sky gets there either.
      .replace("#include <aomap_fragment>", "#include <aomap_fragment>\n{ float deep = min(1., paintLum * 100.); reflectedLight.indirectDiffuse *= deep; reflectedLight.indirectSpecular *= deep; }");
  };
  return m;
}

/** Clear glass is seen by what it mirrors, so the reflection keeps its full strength however thin the glass is. */
export function glassMaterial(opacity: number) {
  const m = new MeshStandardMaterial({ color: "#1b2226", roughness: 0.05, metalness: 0, transparent: true, opacity: Math.min(0.6, Math.max(0.1, opacity)), side: DoubleSide, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneMinusSrcAlphaFactor });
  m.customProgramCacheKey = () => "glass";
  m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace("#include <opaque_fragment>", "float shine = max(totalSpecular.r, max(totalSpecular.g, totalSpecular.b));\ngl_FragColor = vec4(totalDiffuse * diffuseColor.a + totalSpecular, clamp(diffuseColor.a + shine * .3, 0., 1.));"); };
  return m;
}

/**
 * Cockpit glass with a texture, as the game's shader `dynamic_masked_glass_chrome` draws it: where the texture's alpha is full the glass is
 * solid and wears its colour, where it is empty only the glass is left. `uWet` is 1 for colour that is already multiplied by its alpha.
 */
export function paneMaterial(map: Texture, opacity: number) {
  const m = glassMaterial(0.1), u = { uSkin: { value: map }, uWet: { value: 0 } };
  m.roughness = 0.35;
  m.userData = u;
  m.defines = { USE_UV: "" };
  m.customProgramCacheKey = () => "pane";
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D uSkin; uniform float uWet;")
      .replace("#include <map_fragment>", `vec4 texel = texture2D(uSkin, vUv); vec3 skin = mix(texel.rgb, texel.rgb / max(texel.a, 1e-3), uWet); float solid = texel.a;
        skin = mix(pow((skin + .055) / 1.055, vec3(2.4)), skin / 12.92, vec3(lessThanEqual(skin, vec3(.04045))));
        diffuseColor = vec4(mix(vec3(.01), skin * solid, solid), mix(${(Math.min(1, opacity) * 0.1).toFixed(4)}, 1., solid));`)
      .replace("#include <opaque_fragment>", `vec3 glint = totalSpecular * mix(.07, .5, solid); float shine = max(glint.r, max(glint.g, glint.b));
        gl_FragColor = vec4(totalDiffuse * diffuseColor.a + glint, clamp(diffuseColor.a + shine * .3, 0., 1.));`);
  };
  return m;
}
/** The windows of a cockpit from inside. The pilot looks through them, so they mirror next to nothing. */
export function windowMaterial(opacity: number) {
  const m = new MeshStandardMaterial({ color: "#0c1214", roughness: 0.08, metalness: 0, transparent: true, opacity: Math.min(0.12, opacity * 0.16), side: DoubleSide, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneMinusSrcAlphaFactor });
  m.customProgramCacheKey = () => "window";
  m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace("#include <opaque_fragment>", "gl_FragColor = vec4(totalDiffuse * diffuseColor.a + totalSpecular * .07, diffuseColor.a);"); };
  return m;
}
/** A display that is switched off, and a mirror. */
export const screenMaterial = () => new MeshStandardMaterial({ color: "#07090a", roughness: 0.22, metalness: 0, side: DoubleSide });
export const mirrorMaterial = () => new MeshStandardMaterial({ color: "#c9ced2", roughness: 0.04, metalness: 1, side: DoubleSide });

/**
 * The picture's alpha says how much of a colour is light from the sky (see `share` in post.ts), which is the part that occlusion takes
 * away. Something see-through must leave that number as it is.
 */
export function keepShare(m: Material) {
  if (m.blending === NormalBlending) { m.blending = CustomBlending; m.blendSrc = m.premultipliedAlpha ? OneFactor : SrcAlphaFactor; m.blendDst = OneMinusSrcAlphaFactor; }
  if (m.blending !== CustomBlending || m.blendSrcAlpha !== null) return;
  m.blendSrcAlpha = ZeroFactor; m.blendDstAlpha = OneFactor;
}
