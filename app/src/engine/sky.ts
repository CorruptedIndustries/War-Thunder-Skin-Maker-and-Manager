import { BufferAttribute, BufferGeometry, Color, EquirectangularReflectionMapping, HalfFloatType, LinearFilter, Matrix4, Mesh, NoBlending, NoColorSpace, OrthographicCamera, PMREMGenerator, RepeatWrapping, Scene, ShaderMaterial, Texture, TextureLoader, Vector3, WebGLRenderTarget, type WebGLRenderer } from "three";
import type { Lighting } from "./light.ts";
import day from "../assets/sky/day.jpg";
import dusk from "../assets/sky/dusk.jpg";
import overcast from "../assets/sky/overcast.jpg";

type RGB = [number, number, number];
const rad = Math.PI / 180;

/** Where the sun stands over a place at a time of day (solar time): degrees from north over east, and above the horizon. */
export function sunOver(latitude: number, month: number, date: number, hour: number) {
  const day = Math.floor((275 * month) / 9) - Math.floor((month + 9) / 12) + date - 30, b = ((360 * (day - 81)) / 365) * rad, tilt = -23.44 * Math.cos(((360 / 365) * (day + 10)) * rad) * rad;
  const clock = hour + (9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b)) / 60, h = (clock - 12) * 15 * rad, at = latitude * rad;
  const height = Math.asin(Math.sin(at) * Math.sin(tilt) + Math.cos(at) * Math.cos(tilt) * Math.cos(h));
  return { compass: (180 + Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(at) - Math.tan(tilt) * Math.cos(at)) / rad + 360) % 360, height: height / rad };
}
/** The game's hangar: `stars` in the level's settings (68 north, 4 May), `env 13.75` in `config/hangar.blk`. */
export const HANGAR_SUN = sunOver(68, 5, 4, 13.75);
/** An aircraft at rotation 0 looks east; ours stands at `modelRotation -10`. */
export const NOSE = 100;

/** Photographed skies (CC0, see THIRD_PARTY.md). One picture is both what is seen and what lights the scene. */
export type Weather = {
  sky: string;
  /** Where the sun is in the picture, as a share of its width; and where it should stand, as a direction in the aircraft's axes: nose, up, right wing. */
  sunAt: number; sun: RGB;
  /** What a white surface that faces the sun shows of it; and how many suns wide it is, behind cloud. */
  key: RGB; wide: number;
  /** The picture's own colours are multiplied by this, and fade into `haze`: by how much overhead and at the horizon. */
  grade: RGB; mist: [number, number]; haze: RGB;
  /** The sky's light on things, against the sky as it is seen. */
  fill: number | RGB;
  /** The ground beyond the slabs as paint, and lit, as light from below. */
  earth: string; bounce: RGB;
  /** How brightly the haze glows around the sun. */
  glare: number;
  lamps: number;
};
const direction = (compass: number, height: number): RGB => { const a = (compass - NOSE) * rad, c = Math.cos(height * rad); return [c * Math.cos(a), Math.sin(height * rad), c * Math.sin(a)]; };

/**
 * `day` is the game's own light, measured in the owner's pictures of it: with the camera, the aircraft and its paint known, each pixel of
 * white paint says how much sun and how much sky fell on it once the curve is undone. The other two are made up in the same units.
 */
export const WEATHER: Record<Lighting, Weather> = {
  day: { sky: day, sunAt: 0.5961, sun: direction(HANGAR_SUN.compass, HANGAR_SUN.height), key: [1.9, 1.8, 1.47], wide: 1, grade: [0.85, 0.89, 0.78], mist: [0.3, 0.75], haze: [0.4, 0.5, 0.64], fill: [0.28, 0.32, 0.37], earth: "#5d5a47", bounce: [0.2, 0.18, 0.15], glare: 1.6, lamps: 0.6 },
  studio: { sky: overcast, sunAt: 0.582, sun: direction(NOSE + 118, 47), key: [0.5, 0.48, 0.45], wide: 9, grade: [1.15, 1.12, 1.06], mist: [0.1, 0.5], haze: [0.52, 0.56, 0.6], fill: 1, earth: "#5d5a47", bounce: [0.16, 0.15, 0.13], glare: 0.2, lamps: 1 },
  dusk: { sky: dusk, sunAt: 0.6045, sun: direction(NOSE + 128, 11), key: [1.5, 0.86, 0.42], wide: 1.4, grade: [0.5, 0.47, 0.46], mist: [0.05, 0.3], haze: [0.5, 0.33, 0.27], fill: 0.85, earth: "#4c4038", bounce: [0.09, 0.07, 0.06], glare: 0.4, lamps: 2.2 },
};

// The pictures hold x / (1 + x), so that bright cloud survives in eight bits.
const SKY = `uniform sampler2D t; uniform float uTurn; uniform vec3 uGrade, uHaze, uSun, uGlare; uniform vec2 uMist;
  vec3 open(vec3 c) { c = mix(pow((c + .055) / 1.055, vec3(2.4)), c / 12.92, vec3(lessThanEqual(c, vec3(.04045)))); return min(c / max(vec3(.004), 1. - c), vec3(60.)); }
  vec3 sky(vec3 n) {
    float up = asin(clamp(n.y, -1., 1.)) / 1.5707963, near = max(0., dot(n, uSun));
    vec3 s = open(textureLod(t, vec2(atan(n.z, n.x) / 6.2831853 + .5 + uTurn, clamp(up, .004, .996)), 0.).rgb) * uGrade;
    return mix(s, uHaze, mix(uMist.x, uMist.y, exp(-max(up, 0.) * 5.))) + uGlare * (pow(near, 70.) + .22 * pow(near, 7.));
  }`;
const TRIANGLE = () => new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

const pictures = new Map<string, Promise<Texture>>();
function picture(url: string) {
  let p = pictures.get(url);
  if (!p) pictures.set(url, (p = new TextureLoader().loadAsync(url).then((t) => { t.colorSpace = NoColorSpace; t.wrapS = RepeatWrapping; t.generateMipmaps = false; t.minFilter = LinearFilter; return t; })));
  return p;
}

/** How far to turn the picture so that its sun stands where the lamp is. */
const turn = (w: Weather) => w.sunAt - (Math.atan2(w.sun[2], w.sun[0]) / (Math.PI * 2) + 0.5);
const uniforms = (w: Weather, t: Texture | null) => ({ t: { value: t }, uTurn: { value: turn(w) }, uGrade: { value: new Vector3(...w.grade) }, uHaze: { value: new Vector3(...w.haze) }, uMist: { value: w.mist }, uSun: { value: new Vector3(...w.sun).normalize() }, uGlare: { value: new Vector3(...w.key).multiplyScalar(w.glare) } });
export const fillOf = (w: Weather) => (typeof w.fill === "number" ? new Color(w.fill, w.fill, w.fill) : new Color(...w.fill));

/** What the sky throws onto things: the picture above, the lit ground below. The sun itself is left out, it is a lamp of its own. */
export async function skyLight(renderer: WebGLRenderer, which: Lighting) {
  const w = WEATHER[which], map = await picture(w.sky), scene = new Scene(), flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const target = new WebGLRenderTarget(1024, 512, { type: HalfFloatType, depthBuffer: false });
  const quad = new Mesh(TRIANGLE(), new ShaderMaterial({
    depthTest: false, depthWrite: false, blending: NoBlending, uniforms: { ...uniforms(w, map), uEarth: { value: new Vector3(...w.bounce) }, uFill: { value: fillOf(w) } },
    vertexShader: "varying vec2 u; void main() { u = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: `uniform vec3 uEarth, uFill; varying vec2 u; ${SKY} void main() { float a = (u.x - .5) * 6.2831853, h = (u.y - .5) * 3.1415927; gl_FragColor = vec4(mix(uEarth, min(sky(vec3(cos(h) * cos(a), sin(h), cos(h) * sin(a))) * uFill, vec3(5.)), smoothstep(.485, .515, u.y)), 1.); }`,
  }));
  quad.frustumCulled = false;
  scene.add(quad);
  const was = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(scene, flat);
  renderer.setRenderTarget(was);
  target.texture.mapping = EquirectangularReflectionMapping;
  const gen = new PMREMGenerator(renderer), light = gen.fromEquirectangular(target.texture);
  gen.dispose(); target.dispose(); quad.geometry.dispose(); quad.material.dispose();
  return { target: light, map };
}

/** The sky behind everything, drawn for the direction of each pixel. */
export class Sky {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  constructor() {
    this.mesh = new Mesh(TRIANGLE(), new ShaderMaterial({
      depthTest: false, depthWrite: false, blending: NoBlending,
      uniforms: { ...uniforms(WEATHER.day, null), uBack: { value: new Matrix4() }, uFill: { value: new Color(1, 1, 1) } },
      vertexShader: "uniform mat4 uBack; varying vec3 d; void main() { vec4 p = uBack * vec4(position.xy, 1., 1.); d = p.xyz / p.w; gl_Position = vec4(position.xy, 1., 1.); }",
      fragmentShader: `uniform vec3 uFill; varying vec3 d; ${SKY}
        void main() { vec3 n = normalize(d); gl_FragColor = vec4(mix(uHaze, sky(n), smoothstep(-.005, .08, n.y)) * uFill, 0.); }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.visible = false;
    // From the screen back into the level world, for whoever is looking.
    this.mesh.onBeforeRender = (_r, _s, camera) => {
      (this.mesh.material.uniforms.uBack.value as Matrix4).makeRotationAxis(new Vector3(0, 0, 1), -this.lean).multiply(new Matrix4().extractRotation(camera.matrixWorld)).multiply(camera.projectionMatrixInverse);
      this.mesh.material.uniformsNeedUpdate = true;
    };
  }
  set(which: Lighting, map: Texture) {
    Object.assign(this.mesh.material.uniforms, uniforms(WEATHER[which], map));
    this.mesh.visible = true;
  }
  /** Dimmed to what lights things, for pictures of the surroundings that are used as light. */
  set fill(c: Color | null) { (this.mesh.material.uniforms.uFill.value as Color).copy(c ?? new Color(1, 1, 1)); }
  /** How far the level world leans in the aircraft's axes. */
  lean = 0;
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
