import { BasicShadowMap, DepthFormat, DepthTexture, DirectionalLight, Frustum, NearestFilter, OrthographicCamera, RedFormat, Scene, ShaderChunk, UnsignedIntType, Vector2, Vector4, WebGLRenderTarget, type Camera, type Matrix4, type WebGLRenderer } from "three";

/**
 * One sun, three nested shadow pictures in one texture: a sharp one around the aircraft, one four times as wide for what stands near it,
 * one sixteen times as wide for the buildings and trees. They lie still in the world and are only drawn again when something moves, so
 * they cost nothing while looking around and never swim. An edge is as soft as the sun is wide: sharp where a tyre touches the ground,
 * softer the farther it falls.
 */
const SIZE = 4096, NEST = 4;
/** Depth of the pictures, in halves of the smallest one's width. */
const DEEP = 36;
/** Half the width of the sun, as a slope. The real one is 0.0047; a little haze widens it. */
const WIDE = 0.0065;

const GLSL = `
  float shadeNoise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
  vec2 shadeSpot(int i, float n, float turn) { float r = sqrt((float(i) + .5) / n), a = float(i) * 2.39996323 + turn; return vec2(cos(a), sin(a)) * r; }
  /** \`wider\`: how many times wider than the sun the light is, less one. */
  float getShadow(sampler2D map, vec2 size, float strength, float wider, float seed, vec4 at) {
    vec3 c = at.xyz / at.w; vec2 p = c.xy - .5; float edge = max(abs(p.x), abs(p.y));
    // How the depth of this surface changes across the picture: a wide blur would otherwise find the surface itself in the way.
    vec3 dx = dFdx(c), dy = dFdy(c); float det = dx.x * dy.y - dx.y * dy.x;
    vec2 lean = abs(det) < 1e-14 ? vec2(0.) : vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det;
    lean = clamp(lean, vec2(-.22), vec2(.22));
    if (c.z >= 1.) return 1.;
    float noise = shadeNoise(gl_FragCoord.xy + seed * vec2(47., 17.)), pick = edge * (1. + noise * .06);
    float wide = pick < .492 ? 1. : pick < ${(0.492 * NEST).toFixed(3)} ? ${NEST}. : ${NEST * NEST}.;
    if (pick > ${(0.492 * NEST * NEST).toFixed(3)}) return 1.;
    vec4 room = wide < 1.5 ? vec4(0., 0., .6666667, 1.) : vec4(.6666667, wide > ${NEST + 1}. ? .5 : 0., .3333333, .5);
    float texel = wide < 1.5 ? 1. / ${SIZE}. : wide * ${(2 / SIZE).toFixed(8)}, turn = noise * 6.2831853, z = c.z - texel * (wide < 1.5 ? .055 : .09);
    vec2 lo = room.xy + room.zw * .001, hi = room.xy + room.zw * .999;
    const float REACH = .0036; float sum = 0., n = 0.;
    // Far off, where the ground is blurred anyway, four looks have to do.
    if (wide > 5.) { for (int i = 0; i < 4; i++) { vec2 o = shadeSpot(i, 4., turn) * texel * 1.3; sum += step(z + min(0., dot(lean, o)), textureLod(map, clamp(((p + o) / wide + .5) * room.zw + room.xy, lo, hi), 0.).r); } return mix(1., sum * .25, strength); }
    float seek = max(REACH * (1. + wider), texel * 1.5);
    for (int i = 0; i < 7; i++) { vec2 o = shadeSpot(i, 7., turn) * seek; float d = textureLod(map, clamp(((p + o) / wide + .5) * room.zw + room.xy, lo, hi), 0.).r; if (d < z + min(0., dot(lean, o))) { sum += d; n++; } }
    // All clear, or nothing but shade: most of the picture ends here.
    if (n < .5) return 1.; if (n > 6.5) return 1. - strength;
    float soft = clamp((z - sum / n) * (1. + wider) * ${((DEEP * WIDE) / 2).toFixed(5)}, texel * 1.25, seek); sum = 0.;
    for (int i = 0; i < 12; i++) { vec2 o = shadeSpot(i, 12., turn) * soft; sum += step(z + min(0., dot(lean, o)), textureLod(map, clamp(((p + o) / wide + .5) * room.zw + room.xy, lo, hi), 0.).r); }
    return mix(1., sum / 12., strength);
  }`;

let taught = false;
/** Every lit material uses this instead of three's own lookup, whoever made it. */
function teach() {
  if (taught) return;
  taught = true;
  // The last of three versions is the one for plain depth pictures.
  const text = ShaderChunk.shadowmap_pars_fragment, from = text.lastIndexOf("float getShadow( sampler2D shadowMap"), next = text.indexOf("#if NUM_SUN_LIGHT_SHADOWS > 0", from), to = text.lastIndexOf("#endif", next);
  if (from < 0 || to < from) { console.warn("three's shadow code has changed; shadows are plain"); return; }
  ShaderChunk.shadowmap_pars_fragment = `${text.slice(0, from)}${GLSL}\n\t${text.slice(to)}`;
}

type Inner = { getViewportCount(): number; getCamera(i: number): OrthographicCamera; getFrustum(i: number): Frustum; getViewport(i: number): Vector4; getFrameExtents(): Vector2; updateMatrices(l: DirectionalLight): void; _updateMatrix(c: OrthographicCamera, m: Matrix4, f: Frustum): void };

/** Turns `light` into the kind of sun described above. */
export function nest(light: DirectionalLight) {
  teach();
  const s = light.shadow, inner = s as unknown as Inner, frusta = [0, 1, 2].map(() => new Frustum()), cameras = [0, 1, 2].map(() => new OrthographicCamera());
  const views = [new Vector4(0, 0, 1, 1), new Vector4(1, 0, 0.5, 0.5), new Vector4(1, 0.5, 0.5, 0.5)], extent = new Vector2(1.5, 1);
  s.mapSize.set(SIZE, SIZE);
  s.autoUpdate = false;
  s.radius = 0;
  s.bias = 0;
  inner.getViewportCount = () => 3;
  inner.getCamera = (i) => cameras[i];
  inner.getFrustum = (i) => frusta[i];
  inner.getViewport = (i) => views[i];
  inner.getFrameExtents = () => extent;
  inner.updateMatrices = (l) => {
    const own = s.camera, m = s.matrix;
    for (let i = 2; i >= 0; i--) {
      const c = cameras[i], half = own.right * NEST ** i;
      c.left = c.bottom = -half; c.right = c.top = half; c.near = own.near; c.far = own.far;
      c.updateProjectionMatrix();
      c.position.setFromMatrixPosition(l.matrixWorld);
      c.up.set(0, 1, 0);
      if (Math.abs(c.position.x - l.target.position.x) + Math.abs(c.position.z - l.target.position.z) < 1e-3) c.up.set(1, 0, 0);
      c.lookAt(l.target.position);
      c.updateMatrixWorld();
      // The last one is the smallest, and its matrix is what the shader gets; the others are the same picture, scaled.
      inner._updateMatrix(c, m, frusta[i]);
    }
  };
  return light;
}

/** Aims a nested light: `half` is how far the sharpest picture reaches from the middle, in metres. `light.shadow.bias` widens it: 0 is the sun, 9 a bright patch of cloud. */
export function aim(light: DirectionalLight, middle: [number, number, number], towards: { x: number; y: number; z: number }, half: number) {
  const c = light.shadow.camera, deep = half * DEEP, k = deep / 2 / Math.hypot(towards.x, towards.y, towards.z);
  light.target.position.set(...middle);
  light.target.updateMatrixWorld();
  light.position.set(middle[0] + towards.x * k, middle[1] + towards.y * k, middle[2] + towards.z * k);
  light.updateMatrixWorld();
  c.left = c.bottom = -half; c.right = c.top = half; c.near = 0; c.far = deep;
  light.shadow.normalBias = (half / SIZE) * 3;
  light.shadow.needsUpdate = true;
}

/** three makes a colour picture beside the depth, four bytes a pixel that nobody reads. This one has one byte. */
function room() {
  const t = new WebGLRenderTarget(SIZE * 1.5, SIZE, { format: RedFormat, generateMipmaps: false, minFilter: NearestFilter, magFilter: NearestFilter }), d = new DepthTexture(SIZE * 1.5, SIZE, UnsignedIntType);
  d.format = DepthFormat; d.minFilter = d.magFilter = NearestFilter; d.compareFunction = null;
  t.depthTexture = d;
  return t;
}

/** Call once, before anything is drawn. */
export function prepare(r: WebGLRenderer, camera: Camera) {
  teach();
  r.shadowMap.enabled = true;
  r.shadowMap.type = BasicShadowMap;
  r.shadowMap.autoUpdate = false;
  // The first call only notes the kind of shadow; a texture made before it would be thrown away.
  const first = new DirectionalLight(); first.shadow.autoUpdate = false;
  r.shadowMap.needsUpdate = true;
  r.shadowMap.render([first], new Scene(), camera);
}
/** Only the light in use keeps its texture. */
export function give(light: DirectionalLight, on: boolean) {
  const s = light.shadow;
  if (on && !s.map) { s.map = room() as unknown as typeof s.map; s.needsUpdate = true; }
  if (!on && s.map) { s.map.depthTexture?.dispose(); s.map.dispose(); s.map = null; }
}
