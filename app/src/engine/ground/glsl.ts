/** The shaders that paint the land from above. The rules for mixing follow the land shaders of the open-source Dagor Engine. */

const HEAD = `precision highp float; precision highp int; precision highp sampler2DArray;
layout(location = 0) out vec4 oColor;   // colour, share
layout(location = 1) out vec4 oShape;   // slope along x and z, smoothness, share
layout(location = 2) out vec4 oSurface; // nothing, reflectance, fine grain, share
layout(location = 3) out vec4 oRelief;  // height in metres, how much water it holds, nothing, share
in vec2 vAt;
uniform bool uSlopes;
#define NEUTRAL 4.59479341998814
`;

/** One triangle over the whole piece that is being painted. `uTile` is its corner and size in metres. */
export const SHEET = `uniform vec4 uTile; out vec2 vAt; in vec3 position;
void main() { vAt = uTile.xy + (position.xy * .5 + .5) * uTile.zw; gl_Position = vec4(position.xy, 0., 1.); }`;

const SHARE = `uniform sampler2D uWeights, uCells, uTint; uniform vec4 uGrid, uPage; uniform bool uTinted; uniform vec4 uPlace;
  vec3 page(float n, vec2 f) { vec2 at = vec2(mod(n, uPage.w), floor(n / uPage.w)) * uPage.z + uPage.y + f * uPage.x; return textureLod(uWeights, at / vec2(textureSize(uWeights, 0)), 0.).rgb; }
  // How much of this land class lies here. A cell that holds only one needs no picture.
  float share() {
    vec2 c = vec2(vAt.x, -vAt.y) / uGrid.x - uGrid.yz, n = clamp(floor(c), vec2(0.), vec2(textureSize(uCells, 0) - 1)), f = clamp(c - n, 0., 1.);
    vec4 r = texelFetch(uCells, ivec2(n), 0);
    if (r.x < -.5) return 0.;
    if (r.y < 1.5) return 1.;
    vec3 a = page(r.z, f), b = r.y > 4.5 ? page(r.w, f) : vec3(0.);
    float w[6] = float[6](a.x, a.y, a.z, b.x, b.y, b.z), sum = 0.;
    int last = int(r.y) - 1, me = int(r.x);
    if (me < last) return w[me];
    for (int i = 0; i < last; i++) sum += w[i];
    return clamp(1. - sum, 0., 1.);
  }
  vec2 mapped() { return (vAt - uPlace.xy) / uPlace.zw; }
  void lay(float w, vec3 color, vec2 slope, vec4 s, vec2 relief) {
    color *= mix(1., s.z, .7);
    if (uTinted) color *= texture(uTint, vec2(vAt.x, -vAt.y) / 8192. + .5).rgb * NEUTRAL;
    vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
    oColor = vec4(color, 1.) * w; oShape = vec4(n.xz * .5 + .5, s.x, 1.) * w; oSurface = vec4(0., s.y, s.w, 1.) * w; oRelief = vec4(relief, 0., 1.) * w;
  }`;

/** Four layers over a picture of the whole area; a second picture says which lies where, and the one that stands highest shows. */
export const SPLAT = `${HEAD}
uniform sampler2D uMap, uMask, uColor0, uColor1, uColor2, uColor3, uSurface0, uSurface1, uSurface2, uSurface3; uniform vec4 uSizes, uBumps, uLow, uHigh, uPools;
${SHARE}
vec2 slope(sampler2D t, vec2 uv, float a, float bump) { if (!uSlopes) return vec2(0.); vec2 x = dFdx(uv), y = dFdy(uv); return vec2(texture(t, uv + x).a - a, texture(t, uv + y).a - a) * bump * .01 / max(vec2(length(x), length(y)), 1e-7); }
void main() {
  float w = share();
  vec2 at = mapped();
  vec3 map = texture(uMap, at).rgb * NEUTRAL, mask = texture(uMask, at).rgb;
  vec2 t0 = vAt / uSizes.x, t1 = vAt / uSizes.y, t2 = vAt / uSizes.z, t3 = vAt / uSizes.w;
  vec4 c0 = texture(uColor0, t0), c1 = texture(uColor1, t1), c2 = texture(uColor2, t2), c3 = texture(uColor3, t3);
  vec4 s0 = texture(uSurface0, t0), s1 = texture(uSurface1, t1), s2 = texture(uSurface2, t2), s3 = texture(uSurface3, t3);
  vec2 n0 = slope(uColor0, t0, c0.a, uBumps.x), n1 = slope(uColor1, t1, c1.a, uBumps.y), n2 = slope(uColor2, t2, c2.a, uBumps.z), n3 = slope(uColor3, t3, c3.a, uBumps.w);
  float sum = dot(mask, vec3(1.));
  vec4 k = vec4(sum > 1. ? mask / sum : mask, clamp(1. - sum, 0., 1.));
  k = vec4(c0.a, c1.a, c2.a, c3.a) * k + k * .0001;
  k /= dot(k, vec4(1.)); k *= k; k *= k; k *= k; k *= k; k = clamp(k - 2e-10, 0., 1.); k /= dot(k, vec4(1.));
  #define TINTED(c) (mix(map, vec3(1.), clamp(c.a * 1.5 - 1., 0., 1.)) * c.rgb)
  float most = max(max(k.x, k.y), max(k.z, k.w)), grain = most == k.x ? s0.a : most == k.y ? s1.a : most == k.z ? s2.a : s3.a;
  lay(w, TINTED(c0) * k.x + TINTED(c1) * k.y + TINTED(c2) * k.z + TINTED(c3) * k.w, n0 * k.x + n1 * k.y + n2 * k.z + n3 * k.w, vec4(s0.rgb * k.x + s1.rgb * k.y + s2.rgb * k.z + s3.rgb * k.w, grain), vec2(dot(k, mix(uLow, uHigh, vec4(c0.a, c1.a, c2.a, c3.a))), dot(k, uPools)));
}`;

/** One picture, with one repeating texture over it when it has one. */
export const PLAIN = `${HEAD}
uniform sampler2D uMap, uColor0, uSurface0; uniform vec4 uSizes, uBumps; uniform bool uFine;
${SHARE}
void main() {
  float w = share();
  vec3 c = texture(uMap, mapped()).rgb; vec4 s = vec4(0., .5, 1., 0.);
  if (uFine) { vec4 d = texture(uColor0, vAt / uSizes.x); s = texture(uSurface0, vAt / uSizes.x); c *= NEUTRAL * mix(d.rgb, vec3(1.), clamp(d.a * 1.5 - 1., 0., 1.)); }
  lay(w, c, vec2(0.), s, vec2(.1, .5));
}`;

/** A map of numbers: each names a kind of ground made of two textures, turned at random so that they never line up. */
export const KINDS = `${HEAD}
uniform sampler2D uMap, uNumbers, uKinds; uniform sampler2DArray uColors, uSurfaces; uniform vec4 uRepeat; // two sizes, how often the turn changes, how often the pair changes
${SHARE}
float noise(vec2 P) { vec2 i = floor(P), f = P - i; vec4 t = vec4(i, i + 1.); t = t - floor(t / 71.) * 71. + vec2(26., 161.).xyxy; t *= t; t = t.xzxz * t.yyww;
  vec4 h = fract(t / 951.135664); vec2 b = f * f * f * (f * (f * 6. - 15.) + 10.); vec4 q = vec4(b, 1. - b); return dot(h, q.zxzx * q.wwyy); }
vec2 turn(vec2 v, vec2 sc) { return vec2(v.x * sc.y + v.y * sc.x, v.y * sc.y - v.x * sc.x); }
struct Out { vec3 color; float height; vec2 slope; vec4 surface; float relief; };
Out four(vec2 tc, ivec4 kind, int which, vec4 share_, vec2 corner[4], vec3 map) {
  vec2 dx = dFdx(tc), dy = dFdy(tc); vec4 c[4]; vec2 uv[4], sc[4]; float layer[4], up[4], bump[4], tall[4]; vec4 k;
  for (int i = 0; i < 4; i++) {
    vec4 a = texelFetch(uKinds, ivec2(0, kind[i]), 0), b = texelFetch(uKinds, ivec2(1, kind[i]), 0), d = texelFetch(uKinds, ivec2(2, kind[i]), 0);
    float angle = floor(noise(corner[i] * a.z * uRepeat.z) * 128.) / 128. * 6.2831853;
    sc[i] = vec2(sin(angle), cos(angle)); uv[i] = turn(tc, sc[i]); layer[i] = which == 0 ? a.x : a.y; bump[i] = which == 0 ? b.z : b.w; up[i] = which == 0 ? d.z : d.w; tall[i] = which == 0 ? b.x : b.y;
    c[i] = textureGrad(uColors, vec3(uv[i], layer[i]), turn(dx, sc[i]), turn(dy, sc[i]));
    k[i] = (up[i] > .5 ? 1. - c[i].a : c[i].a) * share_[i] + share_[i] * .0001;
  }
  k /= dot(k, vec4(1.)); k *= k; k *= k; k = clamp(k - 2e-10, 0., 1.); k /= dot(k, vec4(1.));
  Out o = Out(vec3(0.), 0., vec2(0.), vec4(0.), 0.); float most = 0.;
  for (int i = 0; i < 4; i++) {
    if (k[i] <= 0.) continue;
    vec2 gx = turn(dx, sc[i]), gy = turn(dy, sc[i]);
    vec4 s = textureGrad(uSurfaces, vec3(uv[i], layer[i]), gx, gy);
    if (uSlopes) o.slope += k[i] * bump[i] * .01 / max(vec2(length(dx), length(dy)), 1e-7) * vec2(textureGrad(uColors, vec3(uv[i] + gx, layer[i]), gx, gy).a - c[i].a, textureGrad(uColors, vec3(uv[i] + gy, layer[i]), gx, gy).a - c[i].a);
    if (k[i] > most) { most = k[i]; o.surface.a = s.a; }
    o.surface.rgb += s.rgb * k[i]; o.color += map * c[i].rgb * k[i]; o.height += c[i].a * k[i]; o.relief += tall[i] * c[i].a * k[i];
  }
  return o;
}
void main() {
  float w = share();
  if (w < 1. / 255.) discard;
  vec2 at = mapped(), n = vec2(textureSize(uNumbers, 0)), p = at * n - .5, f = fract(p); ivec2 q = ivec2(floor(p)), m = ivec2(n);
  vec3 map = texture(uMap, at).rgb * NEUTRAL;
  ivec2 ofs[4] = ivec2[4](ivec2(0, 1), ivec2(1, 1), ivec2(1, 0), ivec2(0, 0)); ivec4 kind; vec2 corner[4];
  for (int i = 0; i < 4; i++) { ivec2 t = q + ofs[i]; corner[i] = (vec2(t) + .5) / n; t = ((t % m) + m) % m; kind[i] = min(int(texelFetch(uNumbers, t, 0).r * 255. + .1), textureSize(uKinds, 0).y - 1); }
  vec4 b = sqrt(vec4(f, 1. - f)), base = b.zxxz * b.yyww;
  vec2 t1 = vAt / uRepeat.x, t2 = turn(vAt / uRepeat.y, vec2(-.22666, .97397));
  Out one = four(t1, kind, 0, base, corner, map), two = four(t2, kind, 1, base, corner, map);
  vec2 mul = vec2(0.); for (int i = 0; i < 4; i++) mul += texelFetch(uKinds, ivec2(2, kind[i]), 0).xy * base[i];
  float v = noise(vAt / uRepeat.w); vec2 k = vec2(one.height, two.height) * vec2(v, 1. - v) * mul + vec2(v, 1. - v) * .0001;
  k /= k.x + k.y; k *= k; k *= k; k /= k.x + k.y;
  lay(w, one.color * k.x + two.color * k.y, one.slope * k.x + two.slope * k.y, vec4(one.surface.rgb * k.x + two.surface.rgb * k.y, k.x > k.y ? one.surface.a : two.surface.a), vec2(one.relief * k.x + two.relief * k.y, .5));
}`;

export const DECAL_VS = `uniform vec4 uTile; in vec3 position; in vec2 uv; out vec2 vUv; out float vOpacity; out vec2 vAt;
void main() { vUv = uv; vOpacity = position.z; vAt = position.xy; gl_Position = vec4((position.xy - uTile.xy) / uTile.zw * 2. - 1., 0., 1.); }`;

/** A decal shows where its own height, kept in the alpha channel, passes how much of it there is at that corner. */
export const DECAL = `${HEAD}
uniform sampler2D uColor0, uSurface0; uniform bool uAbove; uniform float uBump; uniform vec3 uRelief; // low, high, how much water it holds
 in vec2 vUv; in float vOpacity;
void main() {
  vec4 c = texture(uColor0, vUv), s = texture(uSurface0, vUv);
  float amount = clamp((vOpacity - (uAbove ? 1. - c.a : c.a)) * 4., 0., 1.);
  if (amount <= 0.) discard;
  vec2 slope = vec2(0.);
  if (uSlopes) { vec2 x = dFdx(vUv), y = dFdy(vUv); slope = vec2(texture(uColor0, vUv + x).a - c.a, texture(uColor0, vUv + y).a - c.a) * uBump / max(vec2(length(x), length(y)), 1e-7); }
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
  // The hollows drawn for puddles are not to be seen while they are dry.
  float seen = uRelief.z > 1.5 ? 0. : amount;
  oColor = vec4(c.rgb * mix(1., s.z, .7), seen); oShape = vec4(n.xz * .5 + .5, s.x, seen); oRelief = vec4(mix(uRelief.x, uRelief.y, c.a), uRelief.z, 0., amount * .5); oSurface = vec4(0., uRelief.z > 1.5 ? .5 : s.y, s.w, clamp(amount * 10. - 7., 0., 1.));
}`;

// ---- squeezing the result into blocks the graphics card reads directly -----------------------------------------------

const PACK = `precision highp float; precision highp int; precision highp usampler2D;
uint five(float v, float n) { return uint(floor(clamp(v, 0., 1.) * n + .5)); }
uint ends(vec3 c) { return five(c.r, 31.) << 11 | five(c.g, 63.) << 5 | five(c.b, 31.); }
vec3 opened(uint v) { return vec3(float(v >> 11), float(v >> 5 & 63u), float(v & 31u)) / vec3(31., 63., 31.); }
uvec2 threes(vec3 c[16]) {
  vec3 lo = vec3(1.), hi = vec3(0.), mid = vec3(0.);
  for (int i = 0; i < 16; i++) { lo = min(lo, c[i]); hi = max(hi, c[i]); mid += c[i] / 16.; }
  // Which corners of the box the colours run between.
  float rg = 0., bg = 0.; for (int i = 0; i < 16; i++) { vec3 d = c[i] - mid; rg += d.r * d.g; bg += d.b * d.g; }
  vec3 inset = (hi - lo) / 16.; lo += inset; hi -= inset;
  if (rg < 0.) { float t = lo.r; lo.r = hi.r; hi.r = t; }
  if (bg < 0.) { float t = lo.b; lo.b = hi.b; hi.b = t; }
  uint a = ends(hi), b = ends(lo); if (a == b) return uvec2(a | b << 16, 0u);
  if (a < b) { uint t = a; a = b; b = t; }
  vec3 p = opened(a), d = opened(b) - p; float l = 1. / dot(d, d); uint bits = 0u;
  for (int i = 0; i < 16; i++) { int k = int(clamp(dot(c[i] - p, d) * l * 3. + .5, 0., 3.)); bits |= uint(k == 0 ? 0 : k == 1 ? 2 : k == 2 ? 3 : 1) << uint(i * 2); }
  return uvec2(a | b << 16, bits);
}
uvec2 ones(float c[16]) {
  float lo = 1., hi = 0.; for (int i = 0; i < 16; i++) { lo = min(lo, c[i]); hi = max(hi, c[i]); }
  uint a = five(hi, 255.), b = five(lo, 255.); if (a == b) return uvec2(a | b << 8, 0u);
  uint low = 0u, high = 0u;
  for (int i = 0; i < 16; i++) { int k = int(clamp((hi - c[i]) / (hi - lo) * 7. + .5, 0., 7.)); uint v = uint(k == 0 ? 0 : k == 7 ? 1 : k + 1); if (i < 8) low |= v << uint(i * 3); else high |= v << uint(i * 3 - 24); }
  return uvec2(a | b << 8 | low << 16, low >> 16 | high << 8);
}`;

export const FLAT = "in vec3 position; void main() { gl_Position = vec4(position.xy, 0., 1.); }";
/** Colour: eight pixels by four in one number of 128 bits. */
export const PACK_COLOR = `${PACK}
uniform sampler2D uColor; layout(location = 0) out uvec4 o;
vec3 bright(vec3 c) { return mix(pow(c, vec3(1. / 2.4)) * 1.055 - .055, c * 12.92, vec3(lessThanEqual(c, vec3(.0031308)))); }
uvec2 at(ivec2 p) { vec3 c[16]; for (int i = 0; i < 16; i++) c[i] = bright(texelFetch(uColor, p + ivec2(i & 3, i >> 2), 0).rgb); return threes(c); }
void main() { ivec2 p = ivec2(gl_FragCoord.xy) * ivec2(8, 4); o = uvec4(at(p), at(p + ivec2(4, 0))); }`;
/** Slopes (two exact channels, or the alpha and green of the common kind, which arrays can hold everywhere), then smoothness with reflectance and corner light, with the number of the fine grain in the exact channel. */
export const PACK_REST = `${PACK}
uniform sampler2D uShape, uSurface, uRelief; uniform bool uWide;
// The game keeps the relief of the land within a millimetre here, so a place is either high and dry or low enough for water.
float pool(vec2 r) { return (1. - clamp(r.x * 1000., 0., 1.)) * clamp(r.y * .5, 0., 1.); } layout(location = 0) out uvec4 oSlopes; layout(location = 1) out uvec4 oRest;
void main() { ivec2 p = ivec2(gl_FragCoord.xy) * 4; float x[16], z[16], g[16]; vec3 r[16];
  for (int i = 0; i < 16; i++) { ivec2 q = p + ivec2(i & 3, i >> 2); vec3 a = texelFetch(uShape, q, 0).rgb, b = texelFetch(uSurface, q, 0).rgb; x[i] = a.r; z[i] = a.g; r[i] = vec3(pool(texelFetch(uRelief, q, 0).rg), a.b, b.g); g[i] = b.b; }
  vec3 g3[16]; for (int i = 0; i < 16; i++) g3[i] = vec3(z[i]);
  oSlopes = uvec4(ones(x), uWide ? threes(g3) : ones(z)); oRest = uvec4(ones(g), threes(r)); }`;
