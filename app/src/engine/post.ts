import { CustomBlending, DepthTexture, DstColorFactor, LinearMipmapLinearFilter, Matrix4, NormalBlending, OneFactor, ShaderChunk, UnsignedIntType, Vector2, Vector4, ZeroFactor, type Object3D, type PerspectiveCamera, type Scene, type WebGLRenderer } from "three";
import { Lens } from "./lens.ts";
import type { Canopy } from "./post-canopy.ts";
import { fit, METRES, names, Pass, target } from "./post-pass.ts";
import { TONE, terms, type Curve } from "./tone.ts";

/**
 * From the scene to the picture. Everything is drawn in real brightness, without limits, into a picture of its own; then come the dark in
 * the corners, the lens, the glow and the curve, once for all of them. While nothing moves the picture is drawn again a few times, each a
 * fraction of a pixel aside and with other noise, and averaged: edges, soft shadows and occlusion come out clean without costing anything
 * in motion.
 */
export type Look = {
  /** Null keeps colours as painted and only presses highlights. */
  curve: Curve | null;
  /** How much of the light brighter than white spills over. */
  glow: number;
  /** Ambient occlusion: how far it reaches in metres, and how strong it is. */
  reach: number; depth: number;
};
export type Shot = {
  scene: Scene; camera: PerspectiveCamera;
  /** Size of the picture and its place on the canvas, in real pixels. */
  width: number; height: number;
  near: number; far: number;
  look: Look;
  /** Metres from the camera where the background begins to blur, or null for a picture that is sharp all through. */
  focus: number | null;
  /** Only for the background: a sky that fills the picture. */
  sky: Object3D | null;
  /** Holds everything but the aircraft back while somebody paints; 1 leaves it alone. */
  quiet: number; aircraft: number;
  /** What the ground under the aircraft sees of the sky. */
  canopy: Canopy | null;
  /** Called with a number from 0 to 1 that differs from pass to pass. */
  noise(n: number): void;
};
/** How often a still picture is drawn. */
export const PASSES = 16;

let taught = false;
/**
 * The alpha of the picture says how much of a colour is light from the sky and the ground instead of from the sun. Occlusion takes only
 * that part away, whatever material it is.
 */
function teach() {
  if (taught) return;
  taught = true;
  ShaderChunk.opaque_fragment += `
#ifdef OPAQUE
  #ifdef STANDARD
    { const vec3 L_ = vec3(.2126, .7152, .0722); gl_FragColor.a = clamp(dot(reflectedLight.indirectDiffuse + reflectedLight.indirectSpecular, L_) / max(dot(totalDiffuse + totalSpecular + totalEmissiveRadiance, L_), 1e-6), 0., 1.); }
  #else
    gl_FragColor.a = 0.;
  #endif
#endif
`;
}

const OCCLUSION = `${METRES} uniform vec4 uEye; uniform vec2 uPixel; uniform float uReach, uTurn; varying vec2 u;
  vec3 at(vec2 p) { float d = metres(p); return vec3((p * 2. - 1. + uEye.zw) / uEye.xy * d, -d); }
  float order(ivec2 p) { int x = p.x & 3, y = p.y & 3, k = x ^ y; return (float(((k & 1) << 3) | ((y & 1) << 2) | (k & 2) | ((y & 2) >> 1)) + .5) / 16.; }
  void main() {
    if (textureLod(tDepth, u, 0.).r >= 1.) { gl_FragColor = vec4(1., 1e4, 0., 1.); return; }
    vec3 p = at(u), r = at(u + vec2(uPixel.x, 0.)) - p, l = p - at(u - vec2(uPixel.x, 0.)), t = at(u + vec2(0., uPixel.y)) - p, b = p - at(u - vec2(0., uPixel.y));
    vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(t.z) < abs(b.z) ? t : b)), v = normalize(-p);
    // Ground truth ambient occlusion (Jimenez et al. 2016): the free part of the sky, slice by slice.
    float noise = fract(order(ivec2(gl_FragCoord.xy)) + uTurn), noise2 = fract(noise * 7.31 + uTurn * 3.7), wide = min(.3, uReach * uEye.y * .5 / -p.z), sum = 0.;
    p *= .9995;
    for (int s = 0; s < 2; s++) {
      float a = (float(s) + noise) * 1.5707963; vec2 way = vec2(cos(a), sin(a)), step_ = way * wide * vec2(uPixel.x / uPixel.y, 1.);
      vec3 D = vec3(way, 0.), along = D - dot(D, v) * v, axis = normalize(cross(along, v)), flat_ = n - axis * dot(n, axis);
      float len = max(length(flat_), 1e-4), cn = clamp(dot(flat_, v) / len, 0., 1.), an = sign(dot(along, flat_)) * acos(cn);
      vec2 low = vec2(cos(an + 1.5707963), cos(an - 1.5707963)), top = low;
      for (int i = 0; i < 6; i++) {
        float k = (float(i) + noise2) / 6.; k = k * k + uPixel.y * 1.5 / wide;
        vec3 q = at(u + step_ * k) - p, w = at(u - step_ * k) - p; float lq = length(q), lw = length(w);
        top.x = max(top.x, mix(low.x, dot(q, v) / lq, clamp(1.6 * (1. - lq / uReach), 0., 1.)));
        top.y = max(top.y, mix(low.y, dot(w, v) / lw, clamp(1.6 * (1. - lw / uReach), 0., 1.)));
      }
      vec2 h = vec2(-acos(clamp(top.y, -1., 1.)), acos(clamp(top.x, -1., 1.)));
      sum += len * (2. * cn + 2. * (h.x + h.y) * sin(an) - cos(2. * h.x - an) - cos(2. * h.y - an)) * .25;
    }
    gl_FragColor = vec4(clamp(sum * .5, 0., 1.), -p.z, 0., 1.);
  }`;
/** The noise repeats every four pixels, so an average of four by four is free of it. */
const SMOOTH = `uniform sampler2D t; uniform vec2 uPixel; varying vec2 u;
  void main() { vec2 c = textureLod(t, u, 0.).rg; float sum = 0., n = 0.;
    for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) { vec2 s = textureLod(t, u + (vec2(x, y) - 1.5) * uPixel, 0.).rg; float w = max(1e-3, 1. - abs(s.g - c.g) / (c.g * .025)); sum += s.r * w; n += w; }
    gl_FragColor = vec4(sum / n, c.g, 0., 1.); }`;
// What is brighter than white spills over; and a trace of everything does, as in any lens and any air, which is why no shadow is quite black.
const BRIGHT = `uniform sampler2D t; uniform vec2 uPixel; varying vec2 u;
  vec3 over(vec2 p) { vec3 c = min(textureLod(t, p, 0.).rgb, vec3(24.)); float m = max(c.r, max(c.g, c.b)); return c * (max(0., m - 1.9) / max(m, 1e-4) / (1. + m * .12) + .3); }
  void main() { gl_FragColor = vec4((over(u + uPixel * vec2(-1., -1.)) + over(u + uPixel * vec2(1., -1.)) + over(u + uPixel * vec2(-1., 1.)) + over(u + uPixel)) * .25, 1.); }`;
const DEVELOP = `${TONE} ${METRES} uniform sampler2D t, tDark, tGlow; uniform vec2 uHalf, uGlowPixel; uniform float uGlow, uDepth, uPart; uniform sampler2D tCanopy; uniform mat4 uCanopy; uniform vec4 uEye; uniform float uShade; varying vec2 u;
  float free(float d) {
    vec2 p = u / uHalf - .5, f = fract(p); p = (floor(p) + .5) * uHalf; float sum = 0., n = 0.;
    for (int i = 0; i < 4; i++) { vec2 o = vec2(i & 1, i >> 1), s = textureLod(tDark, p + o * uHalf, 0.).rg, b = mix(1. - f, f, o); float w = (b.x * b.y + 1e-3) * max(1e-3, 1. - abs(s.g - d) / (d * .02)); sum += s.r * w; n += w; }
    float a = pow(sum / n, uDepth);
    if (uShade > 0.) {
      vec3 g = (uCanopy * vec4((u * 2. - 1. + uEye.zw) / uEye.xy * d, -d, 1.)).xyz;
      if (max(abs(g.x), abs(g.z)) < 1.) a = min(a, 1. - textureLod(tCanopy, g.xz * .5 + .5, 0.).r * (1. - smoothstep(.04, .4, g.y * uShade)));
    }
    return a;
  }
  vec3 blur(float l) { vec2 o = uGlowPixel * exp2(l) * .5; return textureLod(tGlow, u + o, l).rgb + textureLod(tGlow, u - o, l).rgb + textureLod(tGlow, u + vec2(o.x, -o.y), l).rgb + textureLod(tGlow, u - vec2(o.x, -o.y), l).rgb; }
  void main() {
    vec4 c = textureLod(t, u, 0.);
    if (uDepth > 0. && c.a > 0.) c.rgb *= 1. - c.a * (1. - free(metres(u)));
    if (uGlow > 0.) c.rgb += uGlow * (blur(1.) * .3 + blur(2.) * .28 + blur(3.) * .22 + blur(4.) * .2) * .25;
    gl_FragColor = vec4(screen(tone(c.rgb)), uPart);
  }`;
/** Onto the canvas. The first picture of a movement has its remaining steps smoothed along the edge; later ones do not need it. */
const SHOW = `uniform sampler2D t; uniform vec2 uPixel; uniform float uFirst, uSeed; varying vec2 u;
  float lum(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
  float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    vec3 c = textureLod(t, u, 0.).rgb;
    if (uFirst > .5) {
      float a = lum(textureLod(t, u + uPixel * vec2(-.5, -.5), 0.).rgb), b = lum(textureLod(t, u + uPixel * vec2(.5, -.5), 0.).rgb), d = lum(textureLod(t, u + uPixel * vec2(-.5, .5), 0.).rgb), e = lum(textureLod(t, u + uPixel * .5, 0.).rgb), m = lum(c);
      float lo = min(m, min(min(a, b), min(d, e))), hi = max(m, max(max(a, b), max(d, e)));
      if (hi - lo > max(.045, hi * .11)) {
        vec2 way = vec2(-((a + b) - (d + e)), (a + d) - (b + e)); way = clamp(way / (min(abs(way.x), abs(way.y)) + max((a + b + d + e) * .03, .004)), -6., 6.) * uPixel;
        vec3 near = .5 * (textureLod(t, u - way * .1667, 0.).rgb + textureLod(t, u + way * .1667, 0.).rgb), wide = near * .5 + .25 * (textureLod(t, u - way * .5, 0.).rgb + textureLod(t, u + way * .5, 0.).rgb);
        float w = lum(wide); c = w < lo || w > hi ? near : wide;
      }
    }
    // Eight bits are too few for a slow gradient: half a step of noise hides where one shade becomes the next.
    gl_FragColor = vec4(c + (grain(gl_FragCoord.xy + uSeed) + grain(gl_FragCoord.xy + uSeed + 91.7) - 1.) / 255., 1.);
  }`;

const halton = (i: number, b: number) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };

export class Film {
  private light = target({ samples: 4, depthBuffer: true });
  private sum = target();
  private dark = target(); private darker = target();
  private glow = target({ generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
  private lens = new Lens();
  private occlusion = new Pass(OCCLUSION, names("tDepth uPlanes uEye uPixel uReach uTurn"));
  private smooth = new Pass(SMOOTH, names("t uPixel"));
  private bright = new Pass(BRIGHT, names("t uPixel"));
  private develop = new Pass(DEVELOP, names("t tDepth tDark tGlow uPlanes uHalf uGlowPixel uGlow uDepth uPart uCurve tCanopy uCanopy uShade uEye"), { blending: NormalBlending, transparent: true });
  private show = new Pass(SHOW, names("t uPixel uFirst uSeed"));
  private hush = new Pass("uniform float uQuiet; varying vec2 u; void main() { gl_FragColor = vec4(vec3(uQuiet), 1.); }", names("uQuiet"), { blending: CustomBlending, transparent: true, blendSrc: DstColorFactor, blendDst: ZeroFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor });

  constructor() {
    teach();
    this.light.depthTexture = new DepthTexture(4, 4, UnsignedIntType);
    this.light.texture.name = "film";
  }

  /** Draw one of the passes a picture is made of. The first is a complete picture by itself. */
  take(r: WebGLRenderer, s: Shot, pass: number, part = 1 / (pass + 1)) {
    const W = Math.max(4, Math.round(s.width)), H = Math.max(4, Math.round(s.height)), hw = Math.ceil(W / 2), hh = Math.ceil(H / 2), cam = s.camera, was = { auto: r.autoClear, near: cam.near, far: cam.far };
    // Four samples a pixel take a third of a gigabyte on a 4K screen; the passes of a still picture make up for two.
    const samples = W * H > 5.6e6 ? 2 : 4;
    if (this.light.samples !== samples) { this.light.samples = samples; this.light.dispose(); }
    fit(this.light, W, H); fit(this.sum, W, H);
    const turn = halton(pass, 5);
    s.noise(turn);
    const planes = (near: number, far: number) => {
      cam.near = near; cam.far = far; cam.updateProjectionMatrix();
      const e = cam.projectionMatrix.elements;
      if (pass) { e[8] += ((halton(pass, 2) - 0.5) * 2) / W; e[9] += ((halton(pass, 3) - 0.5) * 2) / H; cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert(); }
      return e;
    };
    r.setClearColor(0, 1);
    let from = s.near, to = s.far;
    if (s.focus !== null) {
      // Behind the focus, by itself: nothing sharp stands in it, so nothing sharp can smear into it.
      const e = planes(s.focus, s.far);
      if (s.sky) s.sky.visible = true;
      r.autoClear = true;
      r.setRenderTarget(this.light);
      r.render(s.scene, cam);
      // The last metres belong to both, or a thread of nothing shows between them; there the blur is still too small to see.
      to = s.focus * 1.05;
      this.lens.blur(r, this.light, W, H, s.focus, s.far, to, e[5]);
    }
    const e = planes(from, to), background = s.scene.background;
    r.setRenderTarget(this.light);
    r.autoClear = false;
    r.clear();
    const back = s.focus !== null ? this.lens.backdrop : null;
    if (back) { s.scene.add(back); s.scene.background = null; if (s.sky) s.sky.visible = false; }
    else if (s.sky) s.sky.visible = true;
    if (s.quiet < 0.999) {
      cam.layers.enableAll(); cam.layers.disable(s.aircraft);
      r.render(s.scene, cam);
      this.hush.set({ uQuiet: s.quiet }); this.hush.draw(r, this.light);
      s.scene.background = null; if (s.sky) s.sky.visible = false;
      back?.removeFromParent();
      cam.layers.set(s.aircraft);
      r.render(s.scene, cam);
      cam.layers.enableAll();
    } else r.render(s.scene, cam);
    back?.removeFromParent();
    s.scene.background = background;
    if (s.sky) s.sky.visible = true;
    r.autoClear = true;

    const depth = this.light.depthTexture, eye = new Vector4(e[0], e[5], e[8], e[9]);
    if (s.look.depth > 0) {
      fit(this.dark, hw, hh); fit(this.darker, hw, hh);
      this.occlusion.set({ tDepth: depth, uPlanes: new Vector2(from, to), uEye: eye, uPixel: new Vector2(1 / W, 1 / H), uReach: s.look.reach, uTurn: turn });
      this.occlusion.draw(r, this.dark);
      this.smooth.set({ t: this.dark.texture, uPixel: new Vector2(1 / hw, 1 / hh) });
      this.smooth.draw(r, this.darker);
    }
    if (s.look.glow > 0) {
      const gw = Math.ceil(W / 4), gh = Math.ceil(H / 4);
      fit(this.glow, gw, gh);
      this.bright.set({ t: this.light.texture, uPixel: new Vector2(1 / W, 1 / H) });
      this.bright.draw(r, this.glow);
    }
    const [a, d, b, c] = s.look.curve ? terms(s.look.curve) : [0, 0, 0, 0];
    this.develop.set({ t: this.light.texture, tDepth: depth, tDark: this.darker.texture, tGlow: this.glow.texture, uPlanes: new Vector2(from, to), uHalf: new Vector2(1 / hw, 1 / hh), uGlow: s.look.glow, uGlowPixel: new Vector2(4 / W, 4 / H), uDepth: s.look.depth, uEye: eye, tCanopy: s.canopy?.texture ?? null, uCanopy: s.canopy ? new Matrix4().multiplyMatrices(s.canopy.ground, cam.matrixWorld) : new Matrix4(), uShade: s.canopy?.ready ? s.canopy.half : 0, uPart: part, uCurve: new Vector4(a, d, b, c) });
    r.autoClear = false;
    this.develop.draw(r, this.sum);
    r.setRenderTarget(null);
    r.autoClear = was.auto; cam.near = was.near; cam.far = was.far;
    cam.updateProjectionMatrix();
    this.passes = pass + 1;
  }
  private passes = 0;

  /** Put what there is so far onto the canvas, inside the viewport set before. */
  print(r: WebGLRenderer) {
    const auto = r.autoClear;
    this.show.set({ t: this.sum.texture, uFirst: this.passes === 1 ? 1 : 0, uSeed: this.passes * 7.13, uPixel: new Vector2(1 / this.sum.width, 1 / this.sum.height) });
    r.autoClear = false;
    this.show.draw(r, null);
    r.autoClear = auto;
  }

  dispose() {
    this.light.depthTexture?.dispose();
    for (const t of [this.light, this.sum, this.dark, this.darker, this.glow]) t.dispose();
    for (const p of [this.occlusion, this.smooth, this.bright, this.develop, this.show, this.hush]) p.dispose();
    this.lens.dispose();
  }
}
