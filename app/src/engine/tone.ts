/**
 * How light becomes a picture. The game bends brightness with the curve of Timothy Lottes ("Advanced Techniques and Optimization of HDR
 * Color Pipelines", GDC 2016), each colour by itself; the numbers are the level's own (`levels/hangar_field_premium.blk`, shader_vars).
 */
/**
 * What stands around the aircraft reflects more light than its textures alone would give, and dark things a little more than that:
 * measured on slabs, tarmac, missiles, fences and trees in pictures of the game, with the sun and sky that make the aircraft's own paint right.
 */
export const AROUND = "diffuseColor.rgb = diffuseColor.rgb * 1.46 + .012;";
export type Curve = { contrast: number; shoulder: number; midIn: number; midOut: number; white: number };
export const GAME_CURVE: Curve = { contrast: 1.28, shoulder: 0.98, midIn: 0.17, midOut: 0.18, white: 5.85 };

/** `x^a / (x^d * b + c)`: b and c follow from what middle grey and white should become. */
export function terms({ contrast: a, shoulder, midIn, midOut, white }: Curve): [a: number, d: number, b: number, c: number] {
  const d = a * shoulder, ma = midIn ** a, md = midIn ** d, wa = white ** a, wd = white ** d, u = (wd - md) * midOut;
  return [a, d, (ma - (midOut * (wd * ma - wa * md * midOut)) / u) / (md * midOut), (wd * ma - wa * md * midOut) / u];
}
export function bend(x: number, curve: Curve) {
  const [a, d, b, c] = terms(curve);
  return Math.min(1, x ** a / (x ** d * b + c));
}

/** `uCurve.x == 0` keeps colours as they are and only presses highlights (Khronos PBR Neutral), which is what the plates in the dark use. */
export const TONE = `uniform vec4 uCurve;
  vec3 tone(vec3 c) {
    if (uCurve.x > 0.) { c = max(c, vec3(1e-6)); return min(pow(c, uCurve.xxx) / (pow(c, uCurve.yyy) * uCurve.z + uCurve.w), vec3(1.)); }
    float low = min(c.r, min(c.g, c.b)); c -= low < .08 ? low - 6.25 * low * low : .04;
    float peak = max(c.r, max(c.g, c.b)); if (peak < .76) return max(c, vec3(0.));
    float to = 1. - .0576 / (peak - .52); return mix(c * (to / peak), vec3(to), 1. - 1. / (.15 * (peak - to) + 1.));
  }
  vec3 screen(vec3 c) { return mix(1.055 * pow(max(c, vec3(1e-6)), vec3(1. / 2.4)) - .055, c * 12.92, vec3(lessThanEqual(c, vec3(.0031308)))); }`;
