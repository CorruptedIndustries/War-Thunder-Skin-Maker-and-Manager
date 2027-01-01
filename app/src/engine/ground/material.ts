import { AROUND } from "../tone.ts";
import { CompressedArrayTexture, LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshStandardMaterial, NoColorSpace, RepeatWrapping, Texture, Vector2, Vector3, type IUniform } from "three";
import type { Painted } from "./bake.ts";

export const WIDE = 6;
export type Looks = {
  uNear: IUniform<Vector3>; uFar: IUniform<Vector3[]>; uReady: IUniform<number>; uColorA: IUniform<Texture | null>; uColorB: IUniform<Texture | null>; uSlopesA: IUniform<Texture | null>; uSlopesB: IUniform<Texture | null>; uRestA: IUniform<Texture | null>; uRestB: IUniform<Texture | null>;
  uGrain: IUniform<Texture | null>; uGrains: IUniform<Vector2>; uMirror: IUniform<Texture | null>; uMirrorDepth: IUniform<Texture | null>; uMirrored: IUniform<Matrix4>; uMirrorOn: IUniform<number>;
  /** How wet it is, as the game counts it: 0 dry, .21 its usual hangar, .4 after rain. */
  uWater: IUniform<number>;
};

/** Values shared with everything that stands on the land and wants its colour (grass). */
export function looks(): Looks {
  return {
    uNear: { value: new Vector3(0, 0, 1) }, uFar: { value: Array.from({ length: WIDE }, () => new Vector3(0, 0, 0)) }, uReady: { value: 0 }, uColorA: { value: null }, uColorB: { value: null }, uSlopesA: { value: null }, uSlopesB: { value: null }, uRestA: { value: null }, uRestB: { value: null },
    uGrain: { value: null }, uGrains: { value: new Vector2(0, 1) }, uMirror: { value: null }, uMirrorDepth: { value: null }, uMirrored: { value: new Matrix4() }, uMirrorOn: { value: 0 }, uWater: { value: 0.21 },
  };
}

export function show(l: Looks, p: Painted, ready: number) {
  l.uNear.value.set(p.near.mid[0], p.near.mid[1], p.near.size);
  p.far.forEach((v, i) => l.uFar.value[i].set(v.mid[0], v.mid[1], v.size));
  [l.uColorA.value, l.uColorB.value] = p.color; [l.uSlopesA.value, l.uSlopesB.value] = p.slopes; [l.uRestA.value, l.uRestB.value] = p.rest;
  l.uReady.value = ready;
}

/** Where water stands. The game draws this from a noise of its own that is in none of its files; this one was set so that the wet places in pictures of the game are wet and the dry ones dry. */
const POOLS = `
  float bumps(vec2 P) { vec2 i = floor(P), f = P - i; vec4 t = vec4(i, i + 1.); t = t - floor(t / 71.) * 71. + vec2(26., 161.).xyxy; t *= t; t = t.xzxz * t.yyww;
    vec4 h = fract(t / 951.135664); vec2 b = f * f * f * (f * (f * 6. - 15.) + 10.); vec4 q = vec4(b, 1. - b); return dot(h, q.zxzx * q.wwyy); }
  float puddles(vec2 p) { float n = .7 * bumps(p / 28. + vec2(10.1, 16.4)) + .3 * bumps(p / 8.68 + vec2(17.17, 27.88)); return clamp(4. * uWater * clamp((n - .5) * 1.7 + .56, 0., 1.) - .37, 0., 1.); }`;

/** Reads the painted land at a place: the sharpest square that is ready and covers it, melting into the next one at its rim. */
export const LAND = (layers: number) => `
  precision highp sampler2DArray;
  uniform vec3 uNear, uFar[${WIDE}]; uniform float uReady; uniform sampler2D uColorA; uniform sampler2DArray uColorB;
  vec2 landAt(vec3 v, vec2 p) { return (p - v.xy) / v.z + .5; }
  float landRim(vec3 v, vec2 p) { vec2 d = abs(p - v.xy) / v.z * 2.; return v.z > 0. ? 1. - smoothstep(.9, .985, max(d.x, d.y)) : 0.; }
  // Layer 0 is the sharp square, the others are the wide ones; the second has the share of the sharper of the two.
  int landLayer(vec2 p, out float share) {
    share = uReady > ${(layers + 0.5).toFixed(1)} ? landRim(uNear, p) : 0.;
    if (share > 0.) return 0;
    for (int i = 0; i < ${layers - 1}; i++) { if (uReady > ${layers.toFixed(1)} - float(i) - .5) { share = landRim(uFar[i], p); if (share > 0.) return i + 1; } }
    share = 1.; return ${layers};
  }`;

/** The painted land under the light of the scene, with the game's fine grain close by and still water where it was painted. */
export function landMaterial(l: Looks, layers: number): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ metalness: 0, roughness: 1 });
  m.name = "land";
  m.userData = l;
  m.customProgramCacheKey = () => `land${layers}`;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, l);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nout vec3 vLand, vLandUp;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvLand = position; vLandUp = normal;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        in vec3 vLand, vLandUp; ${LAND(layers)}
        uniform sampler2D uSlopesA, uRestA, uMirror, uMirrorDepth; uniform sampler2DArray uSlopesB, uRestB, uGrain; uniform vec2 uGrains; uniform mat4 uMirrored; uniform mat3 normalMatrix; uniform float uMirrorOn, uWater;
${POOLS}
        struct Lay { vec3 color; vec2 slope; vec4 rest; };
        Lay landRead(int layer, vec2 p, vec2 dx, vec2 dy) {
          Lay r; vec3 v = layer == 0 ? uNear : uFar[layer - 1]; vec2 uv = landAt(v, p), gx = dx / v.z, gy = dy / v.z;
          if (layer == 0) { r.color = textureGrad(uColorA, uv, gx, gy).rgb; r.slope = textureGrad(uSlopesA, uv, gx, gy).rg; r.rest = textureGrad(uRestA, uv, gx, gy); }
          else { vec3 q = vec3(uv, float(layer - 1)); r.color = textureGrad(uColorB, q, gx, gy).rgb; r.slope = textureGrad(uSlopesB, q, gx, gy).ag; r.rest = textureGrad(uRestB, q, gx, gy); }
          return r;
        }`)
      .replace("#include <map_fragment>", `
        vec2 landP = vLand.xz, landX = dFdx(landP), landY = dFdy(landP); float landShare; int landI = landLayer(landP, landShare);
        Lay lay = landRead(landI, landP, landX, landY);
        if (landShare < 1. && landI < ${layers}) { Lay b = landRead(landI + 1, landP, landX, landY); lay.color = mix(b.color, lay.color, landShare); lay.slope = mix(b.slope, lay.slope, landShare); lay.rest = mix(b.rest, lay.rest, landShare); }
        float landAo = 1., landPool = lay.rest.r * 2., landSmooth = lay.rest.g, landShine = lay.rest.b; vec2 landN = lay.slope * 2. - 1.;
        vec3 landUp = normalize(vLandUp), landNormal; float landWet;
        {
          // The grain of concrete, tarmac, soil or grass, at millimetres. Its number was painted into the land.
          vec2 g = vec2(landP.x, -landP.y) * uGrains.y, gx = vec2(landX.x, -landX.y) * uGrains.y, gy = vec2(landY.x, -landY.y) * uGrains.y;
          float n = lay.rest.a * uGrains.x, k = floor(n + .02), t = max(0., n - k); vec4 grain = textureGrad(uGrain, vec3(g, k), gx, gy);
          if (t > .03) grain = mix(grain, textureGrad(uGrain, vec3(g, k + 1.), gx, gy), t);
          if (uGrains.x <= 0.) grain = vec4(.5);
          lay.color *= grain.r * grain.r * 4.; landSmooth = clamp(landSmooth * grain.r * 2., 0., 1.); landAo *= clamp(grain.b * 2., 0., 1.); if (grain.b > .5) landShine = clamp(landShine * grain.b * 2., 0., 1.);
          // Water darkens what is porous, then fills it until it is a mirror.
          landWet = clamp(3. * puddles(landP) * landPool, 0., 1.) * smoothstep(.992, .998, landUp.y) * (1. - smoothstep(160., 200., length(vViewPosition)));
          lay.color = mix(lay.color, lay.color * lay.color * .8, clamp(landWet / .35, 0., 1.) * (1. - landSmooth));
          landSmooth = mix(landSmooth, 1., clamp((landWet - .2) / .8, 0., 1.)); landShine = mix(landShine, .3535, clamp(landWet * 4. - 1., 0., 1.));
          landWet = clamp((landWet - .45) * 2., 0., 1.);
          vec2 d = mix(vec2(grain.a, 1. - grain.g) * 2. - 1., vec2(0.), landWet);
          landN = landN / max(.2, sqrt(max(0., 1. - dot(landN, landN)))) * (1. - landWet) + d / max(.2, sqrt(max(0., 1. - dot(d, d))));
          landNormal = normalize(vec3(landUp.x / landUp.y + landN.x, 1., landUp.z / landUp.y + landN.y));
        }
        diffuseColor.rgb = lay.color; ${AROUND}`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = 1. - landSmooth;")
      .replace("#include <normal_fragment_maps>", "normal = normalize(normalMatrix * landNormal);")
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
        material.specularColor = material.specularColorBlended = vec3(.16 * landShine * landShine);`)
      .replace("#include <aomap_fragment>", `
        reflectedLight.indirectDiffuse *= landAo; reflectedLight.indirectSpecular *= mix(landAo, 1., landWet);
        if (uMirrorOn > 0. && landWet > 0.) {
          vec4 q = uMirrored * vec4(vLand, 1.); vec2 uv = q.xy / q.w + landN * .01; vec3 seen = texture(uMirror, uv).rgb;
          vec2 px = .5 / vec2(textureSize(uMirrorDepth, 0));
          float there = 1. - dot(step(vec4(1.), vec4(texture(uMirrorDepth, uv + px).r, texture(uMirrorDepth, uv - px).r, texture(uMirrorDepth, uv + vec2(px.x, -px.y)).r, texture(uMirrorDepth, uv + vec2(-px.x, px.y)).r)), vec4(.25));
          vec3 f = material.specularColor + (1. - material.specularColor) * pow(1. - saturate(dot(normal, normalize(vViewPosition))), 5.);
          reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, seen * f, there * landWet * uMirrorOn);
        }`);
  };
  return m;
}

/** The grain textures as one stack. */
export function grainStack(t: CompressedArrayTexture) {
  t.colorSpace = NoColorSpace; t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
