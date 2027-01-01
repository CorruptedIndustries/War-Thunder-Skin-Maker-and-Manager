import { LinearMipmapLinearFilter, Vector2, type DepthTexture, type WebGLRenderer, type WebGLRenderTarget } from "three";
import { fit, METRES, names, Pass, target } from "./post-pass.ts";

/**
 * The blur of what lies far behind the aircraft. It gets a picture that holds only the background, so an aircraft's edge can neither bleed
 * into it nor leave a rim. Each point becomes a disc that grows with its distance, and a disc is filled from averaged copies of the
 * picture, which is what keeps it even: too few single samples are what draws streaks.
 *
 * How large: the game's `config/hangar.blk` has `dof_far_proc_cam_settings 15, 35, 0.008`: from 15 m behind the aircraft to 35 m behind it
 * a disc grows to 0.8 % of the picture's height, for a lens of 90 degrees. One picture of the game follows that to the pixel (12 of 1440 at
 * 21 m, 42 at 38 m); another, from closer by, is milder (27 at 59 m). This ends further away and lies between them.
 */
export const DISC = 0.008;
/** Metres behind the aircraft where the blur begins, and how many more until it is complete. */
export const BEHIND = 16;
const GROWS = 44;

const SIZE = `uniform vec2 uFocus; ${METRES} float disc(float d) { return uFocus.y * clamp((d - uFocus.x) / ${GROWS}., 0., 1.); }`;

export class Lens {
  private half = target({ generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
  private soft = target();
  private back = target();
  /** Half size; alpha is the radius of the disc in pixels of this size. */
  private gather = new Pass(`${SIZE} uniform sampler2D t; uniform vec2 uPixel; varying vec2 u;
    void main() { vec3 sum = vec3(0.); float n = 0., size = 0.;
      for (int i = 0; i < 4; i++) { vec2 p = u + (vec2(i & 1, i >> 1) - .5) * uPixel; vec3 c = min(textureLod(t, p, 0.).rgb, vec3(24.)); float w = 1. / (1. + max(c.r, max(c.g, c.b))); sum += c * w; n += w; size += disc(metres(p)); }
      gl_FragColor = vec4(sum / n, size * .125); }`, names("t tDepth uPlanes uFocus uPixel"));
  private spread = new Pass(`uniform sampler2D t; uniform vec2 uPixel; varying vec2 u;
    void main() {
      vec4 here = textureLod(t, u, 0.); float size = here.a;
      if (size < .35) { gl_FragColor = here; return; }
      const float N = 72.; float level = max(0., log2(size * 1.7725 * 1.35 / sqrt(N))), wide = exp2(level); vec3 sum = here.rgb * .5; float n = .5;
      for (int i = 0; i < 72; i++) {
        float r = sqrt((float(i) + .5) / N) * size, a = float(i) * 2.39996323; vec4 s = textureLod(t, u + vec2(cos(a), sin(a)) * r * uPixel, level);
        // A point adds its light here only if its own disc is large enough to reach.
        float w = smoothstep(r - wide - .5, r + .25, s.a); sum += s.rgb * w; n += w;
      }
      gl_FragColor = vec4(sum / n, size);
    }`, names("t uPixel"));
  private join = new Pass(`${SIZE} uniform sampler2D t, tSoft; uniform vec2 uPixel; varying vec2 u;
    void main() {
      vec2 o = uPixel * .5; vec3 s = (textureLod(tSoft, u + o, 0.).rgb + textureLod(tSoft, u - o, 0.).rgb + textureLod(tSoft, u + vec2(o.x, -o.y), 0.).rgb + textureLod(tSoft, u - vec2(o.x, -o.y), 0.).rgb) * .25;
      gl_FragColor = vec4(mix(textureLod(t, u, 0.).rgb, s, smoothstep(.6, 2.2, disc(metres(u)))), 0.);
    }`, names("t tSoft tDepth uPlanes uFocus uPixel"));
  private copy = new Pass("uniform sampler2D t; varying vec2 u; void main() { gl_FragColor = vec4(textureLod(t, u, 0.).rgb, 0.); }", names("t"));

  /** `near` and `far` are the planes of the picture, `start` is where the blur begins; `narrow` is one over the tangent of half the view's height, as in the projection. */
  blur(r: WebGLRenderer, from: WebGLRenderTarget, w: number, h: number, near: number, far: number, start: number, narrow: number) {
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2), focus = new Vector2(start, 0.5 * DISC * narrow * h), planes = new Vector2(near, far);
    for (const [t, x, y] of [[this.half, hw, hh], [this.soft, hw, hh], [this.back, w, h]] as const) fit(t, x, y);
    const tDepth = from.depthTexture as DepthTexture;
    this.gather.set({ t: from.texture, tDepth, uPlanes: planes, uFocus: focus, uPixel: new Vector2(1 / w, 1 / h) });
    this.gather.draw(r, this.half);
    this.spread.set({ t: this.half.texture, uPixel: new Vector2(1 / hw, 1 / hh) });
    this.spread.draw(r, this.soft);
    this.join.set({ t: from.texture, tSoft: this.soft.texture, tDepth, uPlanes: planes, uFocus: focus, uPixel: new Vector2(1 / hw, 1 / hh) });
    this.join.draw(r, this.back);
  }
  /** The result, to be drawn first in the scene of everything nearer. A pass of its own would make the card resolve the picture once more. */
  get backdrop() { const m = this.copy.set({ t: this.back.texture }).mesh; m.renderOrder = -1000; m.layers.enableAll(); return m; }
  dispose() { for (const t of [this.half, this.soft, this.back]) t.dispose(); for (const p of [this.gather, this.spread, this.join, this.copy]) p.dispose(); }
}
