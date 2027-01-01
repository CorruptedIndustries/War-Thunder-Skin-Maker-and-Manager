import { AROUND } from "../tone.ts";
import { Color, DataArrayTexture, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, BufferAttribute, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, RedFormat, Sphere, UnsignedByteType, Vector3, Vector4, type Texture } from "three";
import type { Paints } from "./bake.ts";
import { block, heightAt, num, text, type Land, type Settings } from "./data.ts";
import type { Looks } from "./material.ts";

/** Grass close to the aircraft, by the rules of the level: which kinds grow on which ground, how tall, how wide, in what colours. */

export type Kind = { name: string; diffuse: string; height: number; heightMore: number; width: number; widthMore: number; density: number; colors: number[]; tiles: number };
/** For each kind of ground, by its number, the grasses on it with their shares. */
export type Sowing = Map<number, { kind: number; share: number }[]>;
const MASKS = ["color_mask_r_from", "color_mask_r_to", "color_mask_g_from", "color_mask_g_to", "color_mask_b_from", "color_mask_b_to"];

export function sowing(settings: Settings | null): { kinds: Kind[]; grows: Sowing; step: number } {
  const small = block(block(settings, "randomGrass"), "small_grass"), types = block(small, "grass_types"), kinds: Kind[] = [], grows: Sowing = new Map();
  // Flowers are in the rules too, but no picture of the place shows one.
  for (const t of types?.blocks ?? []) if (text(t, "diffuse") && t.name.includes("grass")) kinds.push({
    name: t.name, diffuse: text(t, "diffuse"), height: num(t, "height", 0.4), heightMore: num(t, "ht_rnd_add", 0), width: num(t, "hor_size", 0.4), widthMore: num(t, "hor_size_rnd_add", 0), tiles: num(t, "tile_tc_x", 1),
    // The land is either grass or it is not here, so what counts is the density at full weight.
    density: Math.min(1, Math.max(0, num(t, "density_from_weight_mul", 1) + num(t, "density_from_weight_add", 0))), colors: MASKS.map((m) => num(t, m, 0xff808080)),
  });
  for (const d of block(small, "decals")?.blocks ?? []) {
    const list = Object.entries(d.values).flatMap(([name, share]) => { const kind = kinds.findIndex((k) => k.name === name); return kind >= 0 && typeof share === "number" && share > 0 ? [{ kind, share }] : []; }), sum = list.reduce((a, l) => a + l.share, 0);
    if (sum) grows.set(num(d, "id", 255), list.map((l) => ({ ...l, share: l.share / sum })));
  }
  return { kinds, grows, step: num(small, "grass_grid_size", 0.3) };
}

/** Where each blade stands: x, y, z, turn; width, height, kind, chance. The same every time. */
export function sow(land: Land, rules: ReturnType<typeof sowing>, reach: number, most: number): { place: Float32Array; size: Float32Array; count: number } {
  const biome = land.classes.find((c) => text(block(c, "landClassTextures"), "indices")), map = land.maps.find((m) => m.name === text(block(biome, "landClassTextures"), "indices")), side = biome?.values.size, from = biome?.values.offset;
  const none = { place: new Float32Array(0), size: new Float32Array(0), count: 0 };
  if (!map || !rules.grows.size || !Array.isArray(side)) return none;
  const [sx, sz] = side as number[], [ox, oz] = Array.isArray(from) ? (from as number[]) : [0, 0], [cx, cz] = land.around, place: number[] = [], size: number[] = [];
  let seed = 58;
  const chance = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const on = (x: number, z: number) => { const u = Math.floor(((x - ox) / sx) * map.width), v = Math.floor(((z - oz) / sz) * map.height), wrap = (a: number, n: number) => ((a % n) + n) % n; return rules.grows.get(map.of[wrap(v, map.height) * map.width + wrap(u, map.width)]); };
  // Count first: a level that is all meadow gets the same number of blades, further apart.
  let grown = 0, tried = 0;
  for (let z = cz - reach; z < cz + reach; z += 2) for (let x = cx - reach; x < cx + reach; x += 2) if (Math.hypot(x - cx, z - cz) < reach) { tried++; if (on(x, z)) grown++; }
  if (!tried || !grown) return none;
  const step = Math.max(rules.step, Math.sqrt((grown * 4) / most)), wider = step / rules.step;
  for (let z = cz - reach; z < cz + reach; z += step) for (let x = cx - reach; x < cx + reach; x += step) {
    const px = x + chance() * step, pz = z + chance() * step, pick = chance(), a = chance(), b = chance(), c = chance(), list = on(px, pz);
    if (!list || Math.hypot(px - cx, pz - cz) > reach) continue;
    let sum = 0; const kind = (list.find((l) => (sum += l.share) >= pick) ?? list[0]).kind, k = rules.kinds[kind];
    if (c > k.density) continue;
    place.push(px, heightAt(land.heights, px, pz), pz, a * Math.PI);
    size.push((k.width + (b - 0.5) * 2 * k.widthMore) * Math.min(2, wider) * 1.3, (k.height + (c * 2 - 1) * k.heightMore) * 1.2, kind, b);
  }
  return { place: new Float32Array(place), size: new Float32Array(size), count: place.length / 4 };
}

/** One channel out of blocks of the kind the game keeps outlines in. */
export function outline(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h), across = Math.ceil(w / 4);
  for (let b = 0; b * 8 < src.length; b++) {
    const o = b * 8, [p, q] = [src[o], src[o + 1]], table = [p, q];
    for (let i = 1; i < (p > q ? 7 : 5); i++) table.push(p > q ? ((7 - i) * p + i * q) / 7 : ((5 - i) * p + i * q) / 5);
    if (p <= q) table.push(0, 255);
    for (let i = 0; i < 16; i++) { const bit = i * 3, at = o + 2 + (bit >> 3), v = ((src[at] | ((at + 1 < o + 8 ? src[at + 1] : 0) << 8)) >> (bit & 7)) & 7, x = (b % across) * 4 + (i & 3), y = Math.floor(b / across) * 4 + (i >> 2); if (x < w && y < h) out[y * w + x] = table[v]; }
  }
  return out;
}

const hex = (c: number) => new Color().setRGB(((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255, "srgb");

export async function grass(land: Land, l: Looks, paints: Paints, reach = 95, most = 60000): Promise<Mesh | null> {
  const rules = sowing(land.settings), { place, size, count } = sow(land, rules, reach, most);
  if (!count) return null;
  const names = [...new Set(rules.kinds.map((k) => k.diffuse))], [color, shapes] = await Promise.all([paints.stack(names, 256, true), Promise.all(names.map((n) => paints.blocks(`${n}_a`, 256)))]);
  const first = shapes.find((s) => s);
  if (!color || !first) return null;
  const { width: w, height: h } = first, cut = new Uint8Array(w * h * names.length);
  shapes.forEach((s, i) => { if (s && s.code === "ATI1" && s.width === w && s.height === h) cut.set(outline(s.mips[0].data, w, h), i * w * h); });
  const shape = paints.add(new DataArrayTexture(cut, w, h, names.length));
  shape.format = RedFormat; shape.type = UnsignedByteType; shape.unpackAlignment = 1; shape.generateMipmaps = true; shape.minFilter = LinearMipmapLinearFilter; shape.magFilter = LinearFilter; shape.anisotropy = 4; shape.needsUpdate = true;

  const g = new InstancedBufferGeometry(), P: number[] = [], U: number[] = [], I: number[] = [];
  // Two crossed cards, each leaning a little.
  for (let c = 0; c < 2; c++) { const n = P.length / 3; for (const [x, y] of [[-0.5, 0], [0.5, 0], [-0.5, 1], [0.5, 1]]) { P.push(c ? 0.12 * y : x, y, c ? x : 0.12 * y); U.push(x + 0.5, 1 - y); } I.push(n, n + 1, n + 2, n + 2, n + 1, n + 3); }
  g.setAttribute("position", new BufferAttribute(new Float32Array(P), 3)); g.setAttribute("normal", new BufferAttribute(new Float32Array(P.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setAttribute("uv", new BufferAttribute(new Float32Array(U), 2)); g.setIndex(I);
  g.setAttribute("iPlace", new InstancedBufferAttribute(place, 4)); g.setAttribute("iSize", new InstancedBufferAttribute(size, 4));
  g.instanceCount = count; g.boundingSphere = new Sphere(new Vector3(land.around[0], heightAt(land.heights, ...land.around), land.around[1]), reach + 8);

  const n = rules.kinds.length, looks = rules.kinds.map((k) => new Vector4(names.indexOf(k.diffuse), k.tiles, 0, 0)), tones = rules.kinds.flatMap((k) => k.colors.map((c) => { const t = hex(c); return new Vector3(t.r, t.g, t.b); }));
  const m = new MeshStandardMaterial({ side: DoubleSide, roughness: 0.85, metalness: 0 });
  m.name = "grass";
  m.customProgramCacheKey = () => `grass${n}`;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uReady: l.uReady, uFar: l.uFar, uColorB: l.uColorB, uRestB: l.uRestB, uKind: { value: looks }, uTone: { value: tones }, uCard: { value: color as Texture }, uShape: { value: shape } });
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>
        precision highp sampler2DArray;
        in vec4 iPlace, iSize; uniform sampler2DArray uColorB, uRestB; uniform vec3 uFar[6]; uniform vec4 uKind[${n}]; uniform vec3 uTone[${n * 6}];
        out vec3 vBlade; flat out vec3 vRoot, vRed, vGreenA, vGreenB, vBlue;
        // Grass stands only where the painted land shows its fine grain: not on what was laid over it.
        vec4 rootAt(sampler2DArray t, float level) { vec2 a = (iPlace.xz - uFar[0].xy) / uFar[0].z + .5; bool in0 = all(lessThan(abs(a - .5), vec2(.49))); return in0 ? textureLod(t, vec3(a, 0.), level) : textureLod(t, vec3((iPlace.xz - uFar[1].xy) / uFar[1].z + .5, 1.), level); }`)
      .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\nfloat bs = sin(iPlace.w), bc = cos(iPlace.w); objectNormal = normalize(vec3(position.x * bc * .7, 1., position.x * bs * .7));")
      .replace("#include <begin_vertex>", `
        float grows = step(4.4, rootAt(uRestB, 0.).a * 255. / 23.); int kind = int(iSize.z + .5);
        vec3 blade = vec3(position.x * iSize.x, position.y * iSize.y, position.z * iSize.x) * grows;
        vec3 transformed = iPlace.xyz + vec3(blade.x * bc - blade.z * bs, blade.y - .02, blade.x * bs + blade.z * bc);
        vBlade = vec3(uv.x * uKind[kind].y, uv.y, uKind[kind].x); vRoot = rootAt(uColorB, 2.).rgb;
        vRed = mix(uTone[kind * 6], uTone[kind * 6 + 1], iSize.w); vGreenA = uTone[kind * 6 + 2]; vGreenB = uTone[kind * 6 + 3]; vBlue = mix(uTone[kind * 6 + 4], uTone[kind * 6 + 5], iSize.w);`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nprecision highp sampler2DArray; uniform sampler2DArray uCard, uShape; in vec3 vBlade; flat in vec3 vRoot, vRed, vGreenA, vGreenB, vBlue;")
      .replace("#include <map_fragment>", `
        vec2 across = vec2(length(dFdx(vBlade.xy)), length(dFdy(vBlade.xy))) * ${w}.; float shrunk = clamp(log2(max(across.x, across.y)), 0., 3.);
        // The outline is a distance to the edge of the blade, which lies at one half.
        if (texture(uShape, vBlade).r < .5 - shrunk * .012) discard;
        vec4 card = texture(uCard, vBlade); vec3 c = mix(mix(vRoot * 8., vRed, card.r), vBlue, card.b) * mix(vGreenA, vGreenB, card.g) * 4.59479;
        // The rules give a summer green; in the pictures it is autumn.
        c *= vec3(1.5, .95, .6);
        diffuseColor.rgb = mix(vRoot, c, clamp((1. - vBlade.y) * 6., 0., 1.)) * mix(.55, 1.15, 1. - vBlade.y); ${AROUND}`)
      .replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nnormal = normalize(vNormal); nonPerturbedNormal = normal;")
      .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nmaterial.specularColor = material.specularColorBlended = vec3(.012);");
  };
  const mesh = new Mesh(g, m);
  mesh.name = "grass"; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
  return mesh;
}
