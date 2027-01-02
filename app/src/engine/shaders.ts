/** Passes that draw into a texture. `flat` vertex shaders place each triangle where it sits in the texture. */
import { REPEAT, TANK } from "./surface.ts";

const HEAD = `precision highp float; precision highp int; precision highp sampler2D;`;

export const QUAD_VS = `${HEAD}
in vec3 position; out vec2 vUv;
void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }`;

export const FLAT_VS = `${HEAD}
in vec3 position; in vec3 normal; in vec2 uv; out vec3 vPos; out vec3 vNorm;
void main() { vPos = position; vNorm = normal; gl_Position = vec4(uv * 2. - 1., 0., 1.); }`;

/** A tank's camouflage where it lies in the tank's own texture. */
export const PATTERN_VS = `${HEAD}
in vec2 uv; in vec2 camo; out vec2 vCamo;
void main() { vCamo = (camo - .5) * ${REPEAT.toFixed(3)} + .5; gl_Position = vec4(uv * 2. - 1., 0., 1.); }`;
export const PATTERN_FS = `${HEAD}
uniform sampler2D tCamo; in vec2 vCamo; out vec4 o; void main() { o = vec4(texture(tCamo, vCamo).rgb, 1.); }`;
/** What a tank shows before anything is painted, before the corners are darkened; how dark they get is in the alpha. */
export const GROUND_FS = `${HEAD}${TANK}
uniform sampler2D tOwn; uniform sampler2D tPattern; uniform sampler2D tOffset; in vec2 vUv; out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); vec2 off = texelFetch(tOffset, p, 0).xy; vec4 own = texture(tOwn, vUv);
  vec3 camo = off.x > 9000. ? vec3(.5) : texelFetch(tPattern, p + ivec2(off), 0).rgb; float dark = corner(own.a);
  o = vec4(toScreen(min(mix(toLight(own.rgb) / dark, toLight(camo), own.a), 1.)), dark);
}`;

/** Seen from above: nose to the right, right wing down. */
export const ABOVE_VS = `${HEAD}
uniform vec4 map; in vec3 position; in vec3 normal; out float up;
void main() { up = normal.y; gl_Position = vec4((position.xz - map.xy) * map.zw, 0., 1.); }`;
export const ABOVE_FS = `${HEAD} in float up; out vec4 o; void main() { if (up < -.2) discard; o = vec4(vec3(.24 + .13 * up) + vec3(0., 0., .02), 1.); }`;

export const COVER_FS = `${HEAD} out vec4 o; void main() { o = vec4(1. / 255., 0., 0., 1.); }`;

/** Start of the padding map: covered texels point at themselves, the rest at nothing yet. */
export const SEED_FS = `${HEAD}
uniform sampler2D tCover; out vec4 o;
void main() { o = texelFetch(tCover, ivec2(gl_FragCoord.xy), 0).r > 0. ? vec4(0.) : vec4(9999.); }`;

/** Jump flooding: each texel learns the offset to the nearest covered one. */
export const FLOOD_FS = `${HEAD}
uniform sampler2D tOffset; uniform int step_; out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(tOffset, 0);
  vec2 best = texelFetch(tOffset, p, 0).xy;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 d = ivec2(x, y) * step_, q = p + d;
    if (q.x < 0 || q.y < 0 || q.x >= size.x || q.y >= size.y) continue;
    vec2 c = texelFetch(tOffset, q, 0).xy;
    if (c.x > 9000.) continue;
    c += vec2(d);
    if (dot(c, c) < dot(best, best)) best = c;
  }
  o = vec4(best, 0., 0.);
}`;

export const SEGMENTS = 24;

/** Coverage of a run of brush segments. Blended with MAX, so a stroke never darkens where it crosses itself. */
export const BRUSH_FS = `${HEAD}
uniform vec4 a[${SEGMENTS}]; uniform vec4 b[${SEGMENTS}]; uniform vec3 n[${SEGMENTS}];
uniform int count; uniform float hardness; uniform float texel; uniform float spray;
float hash(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
in vec3 vPos; in vec3 vNorm; out vec4 o;
void main() {
  vec3 nn = normalize(vNorm); float m = 0.;
  for (int i = 0; i < count; i++) {
    vec3 ab = b[i].xyz - a[i].xyz, ap = vPos - a[i].xyz;
    float t = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-12), 0., 1.);
    float r = mix(a[i].w, b[i].w, t), d = length(ap - ab * t);
    // Never sharper than one texel, or hard edges turn into stairs.
    float soft = max(r * (1. - hardness), texel);
    float f = 1. - smoothstep(r - soft, r, d);
    // Skips the far side of a thin wing, not the side walls of hatches and rivet plates.
    m = max(m, f * smoothstep(-.5, -.2, dot(nn, n[i])));
  }
  if (spray > 0. && m > 0.) {
    // Droplets of a real size, about 6 mm, thinning out towards the edge.
    float drop = step(hash(floor(vPos * 160.) + 7.), m * m * (1.15 - spray * .55));
    m = mix(m, drop * m, spray);
  }
  o = vec4(m);
}`;

export const BAKE_FS = `${HEAD}
uniform sampler2D tMask; uniform vec3 color; uniform float opacity; out vec4 o;
void main() { float m = texelFetch(tMask, ivec2(gl_FragCoord.xy), 0).r * opacity; o = vec4(color * m, m); }`;

export const BASE_FS = `${HEAD}
uniform sampler2D tBase; in vec2 vUv; out vec4 o; void main() { o = texture(tBase, vUv); }`;

/** Glass is painted with its colour multiplied by its alpha, so that a picture keeps clean edges where nothing is beside it. */
export const PANE_FS = `${HEAD}
uniform sampler2D tBase; in vec2 vUv; out vec4 o; void main() { vec4 c = texture(tBase, vUv); o = vec4(c.rgb * c.a, c.a); }`;
/** And back, for the game. What is clear takes the colour of the nearest paint, or the smaller sizes would get dark edges. */
export const STRAIGHT_FS = `${HEAD}
uniform sampler2D tBase; in vec2 vUv; out vec4 o;
void main() {
  float a = textureLod(tBase, vUv, 0.).a; vec4 c = vec4(0.);
  for (int i = 0; i < 13; i++) { c = textureLod(tBase, vUv, float(i)); if (c.a > .004) break; }
  o = vec4(c.a > 0. ? c.rgb / c.a : vec3(0.), a);
}`;

/**
 * Shared ending of every layer. `detail` shades the paint with the panel lines of the texture underneath. With `finish`
 * on, the layer writes gloss and metal instead of colour, wherever it covers.
 */
const LAYER_END = `
uniform sampler2D tBase; uniform float detail; uniform float opacity; uniform vec4 finish;
/** On a tank what is worn is in the alpha of its texture: there the paint is left out, as far as detail says. */
uniform float wears;
/** Where the tyres are, and whether this layer leaves them alone. */
uniform sampler2D tKeep; uniform float keep;
vec4 layer(vec4 c, vec2 uv) {
  c *= 1. - keep * min(1., texture(tKeep, uv).r * 900.);
  if (wears > 0.) c *= mix(1., smoothstep(.05, .4, texture(tBase, uv).a), detail);
  if (finish.a > 0.) return vec4(finish.rgb * c.a, c.a) * opacity;
  if (detail > 0. && wears == 0.) {
    // The same patch of aircraft at every texture size, so an export looks like the editor.
    vec3 near = texture(tBase, uv).rgb, wide = textureLod(tBase, uv, log2(float(textureSize(tBase, 0).x) / 64.)).rgb;
    const vec3 L = vec3(.299, .587, .114);
    c.rgb = min(c.rgb * mix(1., clamp((dot(near, L) + .02) / (dot(wide, L) + .02), 0., 1.7), detail), vec3(c.a));
  }
  return c * opacity;
}`;

export const COAT_FS = `${HEAD}${LAYER_END}
uniform vec3 color; in vec2 vUv; out vec4 o; void main() { o = layer(vec4(color, 1.), vUv); }`;

/** Patterns are worked out from the place on the aircraft, not on the texture, so they run across every seam. */
export const CAMO_FS = `${HEAD}
uniform int style; uniform vec3 colors[4]; uniform int count; uniform float scale; uniform float soft; uniform float seed; uniform float angle;
uniform vec3 lo; uniform vec3 hi; in vec3 vPos; in vec3 vNorm; out vec4 o;
float h1(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 h3(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float vn(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h1(i), h1(i + vec3(1,0,0)), f.x), mix(h1(i + vec3(0,1,0)), h1(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h1(i + vec3(0,0,1)), h1(i + vec3(1,0,1)), f.x), mix(h1(i + vec3(0,1,1)), h1(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { return vn(p) * .57 + vn(p * 2.03 + 11.) * .28 + vn(p * 4.1 + 23.) * .15; }
/** Noise bunches around the middle; this spreads it so each colour gets an equal share. */
float even(float f) { return .5 + .5 * tanh((f - .5) * 5.2); }
vec3 pick(float v) {
  float x = clamp(v, 0., .9999) * float(count); int i = int(x); float f = fract(x);
  float w = clamp(soft * .5 + fwidth(x) * .75, 1e-4, .5);
  vec3 c = colors[i];
  if (i + 1 < count) c = mix(c, colors[i + 1], smoothstep(1. - w, 1. + w, f));
  if (i > 0) c = mix(colors[i - 1], c, smoothstep(-w, w, f));
  return c;
}
void main() {
  float a = radians(angle), ca = cos(a), sa = sin(a);
  vec3 p = vec3(vPos.x * ca - vPos.z * sa, vPos.y, vPos.x * sa + vPos.z * ca), s = vec3(seed * 13.7, seed * 7.1, seed * 3.3), c;
  if (style == 1) c = pick(even(fbm(p / scale * 1.4 + s)));
  else if (style == 2) {
    // Shards: cells of a stretched, leaning space.
    vec3 q = vec3(p.x * .55 + p.z * .5, p.y * 1.1 + p.x * .35, p.z * .9 - p.x * .28) / scale * 1.25 + s, i = floor(q), best = vec3(0.); float d1 = 9., d2 = 9.;
    for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec3 g = i + vec3(x, y, z), r = g + h3(g) - q; float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; best = g; } else if (d < d2) d2 = d;
    }
    c = colors[int(h1(best + 5.) * .9999 * float(count))];
  }
  else if (style == 3) { float cell = scale * .11; vec3 q = (floor(p / cell) + .5) * cell; c = colors[int(clamp(even(fbm(q / scale * 1.4 + s) + (h1(floor(p / cell)) - .5) * .13), 0., .9999) * float(count))]; }
  else if (style == 4) {
    float warp = fbm(vec3(p.x * .4, p.y, p.z) / scale * 1.3 + s) * 2.4, w = abs(fract((p.x + p.y * .35) / scale * 1.1 + warp) - .5) * 2.;
    float cut = .56 + .3 * (fbm(p / scale * 2.2 + s + 40.) - .5), e = max(soft * .4, fwidth(w));
    int k = count > 2 ? 1 + int(h1(floor(vec3((p.x + p.y * .35) / scale * 1.1 + warp, 0., 0.)) + s) * .9999 * float(count - 1)) : 1;
    c = mix(colors[0], colors[k], smoothstep(cut - e, cut + e, w));
  }
  else if (style == 5) {
    vec3 n = abs(normalize(vNorm)); vec2 q = (n.y > .62 ? p.xz : p.xy) / (scale * .5) + seed * 3.7;
    float row = floor(q.y / .866), u = q.x - (mod(row, 2.) < .5 ? 0. : .5), v = q.y / .866 - row; float col = floor(u), f = fract(u);
    float half_ = f * 2. < v ? -1. : (2. - f * 2. < v ? 1. : 0.);
    vec3 cell = vec3(col + half_ * .5, row, half_);
    c = colors[int(clamp(even(fbm(vec3(col + half_ * .5, row, seed) * .33 + s)) * .72 + h1(cell + s) * .28, 0., .9999) * float(count))];
  }
  else {
    vec3 t = (vPos - lo) / max(hi - lo, vec3(1e-3)); float down = .5 - .5 * normalize(vNorm).y;
    float v = mix(mix(1. - t.y, down, .75), 1. - t.x, sa * sa), x = clamp((v - .5) / max(.02, .15 + soft * .85) + .5, 0., 1.) * float(count - 1); int i = min(int(x), count - 2);
    c = count < 2 ? colors[0] : mix(colors[i], colors[i + 1], smoothstep(0., 1., x - float(i)));
  }
  o = vec4(c, 1.);
}`;

export const PAINT_FS = `${HEAD}${LAYER_END}
uniform sampler2D tPaint; uniform sampler2D tMask; uniform sampler2D tOffset;
uniform bool live; uniform bool erase; uniform vec3 color; uniform float strength; in vec2 vUv; out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); vec2 off = texelFetch(tOffset, p, 0).xy;
  if (off.x > 9000.) discard;
  p += ivec2(off);
  vec4 c = texelFetch(tPaint, p, 0);
  if (live) { float m = texelFetch(tMask, p, 0).r * strength; c = erase ? c * (1. - m) : vec4(color * m, m) + c * (1. - m); }
  o = layer(c, vUv);
}`;

/** An image projected onto the surface along \`dir\`. Only faces that look towards it take it. */
export const DECAL_FS = `${HEAD}
uniform sampler2D tImage; uniform vec3 center; uniform vec3 right; uniform vec3 up; uniform vec3 dir; uniform vec3 size; uniform vec2 flip; uniform float both;
in vec3 vPos; in vec3 vNorm; out vec4 o;
void main() {
  vec3 d = vPos - center;
  vec2 q = vec2(dot(d, right), dot(d, up)) / size.xy;
  vec2 uv = vec2(.5 + q.x * flip.x, .5 - q.y * flip.y);
  vec4 c = texture(tImage, uv);
  float inside = step(abs(q.x), .5) * step(abs(q.y), .5) * step(abs(dot(d, dir)), size.z);
  float face = dot(normalize(vNorm), dir);
  // Glass is one sheet seen from both sides.
  o = c * inside * smoothstep(-.3, -.1, both > 0. ? abs(face) : face);
}`;

/** A layer that was drawn on its own first, moved into the padding around each panel. */
export const SHIFT_FS = `${HEAD}${LAYER_END}
uniform sampler2D tPaint; uniform sampler2D tOffset; in vec2 vUv; out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); vec2 off = texelFetch(tOffset, p, 0).xy;
  if (off.x > 9000.) discard;
  o = layer(texelFetch(tPaint, p + ivec2(off), 0), vUv);
}`;

/** The paint of a tank by itself has nothing under it to darken or tint, so what the tank shows is brought along. The layer's own share stays. */
export const OVERLAY_FS = `${HEAD}
uniform sampler2D tUnder; uniform sampler2D tLayer; uniform sampler2D tGround; uniform int mode; out vec4 o;
float lum(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
vec3 fit(vec3 c) { float l = lum(c), n = min(c.r, min(c.g, c.b)), x = max(c.r, max(c.g, c.b)); if (n < 0.) c = l + (c - l) * l / (l - n); if (x > 1.) c = l + (c - l) * (1. - l) / (x - l); return c; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); vec4 u = texelFetch(tUnder, p, 0), l = texelFetch(tLayer, p, 0);
  if (l.a <= 0.) discard;
  vec3 c = l.rgb / l.a, b = u.rgb + texelFetch(tGround, p, 0).rgb * (1. - u.a), r;
  if (mode == 0) r = mix(2. * b * c, 1. - 2. * (1. - b) * (1. - c), step(.5, b));
  else if (mode == 1) r = fit(c + lum(b) - lum(c));
  else if (mode == 2) r = b * c;
  else if (mode == 3) r = b + c - b * c;
  else r = min(b + c, 1.);
  o = vec4(r * l.a, l.a) + u * (1. - l.a);
}`;

/** Blend modes the graphics card cannot do by itself: they need to see what is underneath. */
export const COMBINE_FS = `${HEAD}
uniform sampler2D tUnder; uniform sampler2D tLayer; uniform int mode; out vec4 o;
float lum(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
vec3 fit(vec3 c) { float l = lum(c), n = min(c.r, min(c.g, c.b)), x = max(c.r, max(c.g, c.b)); if (n < 0.) c = l + (c - l) * l / (l - n); if (x > 1.) c = l + (c - l) * (1. - l) / (x - l); return c; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); vec4 u = texelFetch(tUnder, p, 0), l = texelFetch(tLayer, p, 0);
  if (l.a <= 0.) discard;
  vec3 c = l.rgb / l.a, r = mode == 0 ? mix(2. * u.rgb * c, 1. - 2. * (1. - u.rgb) * (1. - c), step(.5, u.rgb)) : fit(c + lum(u.rgb) - lum(c));
  o = vec4(mix(u.rgb, r, l.a), u.a);
}`;
