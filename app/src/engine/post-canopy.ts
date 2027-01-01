import { AddEquation, CustomBlending, DoubleSide, Matrix4, Mesh, NearestFilter, NoBlending, OneFactor, OrthographicCamera, Scene, ShaderMaterial, UnsignedByteType, Vector3, type BufferGeometry, type WebGLRenderer } from "three";
import { names, Pass, target } from "./post-pass.ts";

const SIZE = 256, WAYS = 64;

/**
 * How much of the sky the ground under an aircraft can see. Occlusion taken from the finished picture knows only what is in the picture
 * and only a short way; a wing two metres up shades the ground much farther than that. So the aircraft is pressed flat onto the ground
 * along 64 directions of the sky, evenly by how much light comes from them, and the share of hits is kept.
 */
export class Canopy {
  private hits = target({ type: UnsignedByteType, minFilter: NearestFilter, magFilter: NearestFilter });
  private sum = target();
  private flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private press = new ShaderMaterial({
    depthTest: false, depthWrite: false, blending: NoBlending, side: DoubleSide, uniforms: names("uGround uWay"),
    vertexShader: "uniform mat4 uGround; uniform vec3 uWay; void main() { vec3 p = (uGround * vec4(position, 1.)).xyz; gl_Position = vec4(p.xz - max(p.y, 0.) * uWay.xz / uWay.y, 0., 1.); }",
    fragmentShader: "void main() { gl_FragColor = vec4(1.); }",
  });
  private add = new Pass(`uniform sampler2D t; varying vec2 u; void main() { gl_FragColor = vec4(textureLod(t, u, 0.).r / ${WAYS}., 0., 0., 1.); }`, names("t"), { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, transparent: true });
  /** From the aircraft's axes to the ground's: x and z run from -1 to 1 over the picture, y is the height, in halves of its width too. */
  readonly ground = new Matrix4();
  half = 1;
  ready = false;

  constructor() { this.hits.setSize(SIZE, SIZE); this.sum.setSize(SIZE, SIZE); }
  get texture() { return this.sum.texture; }

  /** `x`, `y` is a point of the ground, `tilt` how it rises along the aircraft. */
  bake(r: WebGLRenderer, shapes: BufferGeometry[], x: number, y: number, tilt: number, half: number) {
    const scene = new Scene(), auto = r.autoClear;
    this.half = half;
    this.ground.makeScale(1 / half, 1 / half, 1 / half).multiply(new Matrix4().makeRotationZ(-tilt)).multiply(new Matrix4().makeTranslation(-x, -y, 0));
    this.press.uniforms.uGround.value = this.ground;
    for (const g of shapes) { const m = new Mesh(g, this.press); m.frustumCulled = false; scene.add(m); }
    r.setClearColor(0, 1);
    r.autoClear = false;
    r.setRenderTarget(this.sum); r.clear();
    for (let i = 0; i < WAYS; i++) {
      // Lambert's law: the sky's share of light falls off with the cosine, so equal parts of a disc make equal parts of light.
      const d = Math.sqrt((i + 0.5) / WAYS), a = i * 2.39996323;
      this.press.uniforms.uWay.value = new Vector3(d * Math.cos(a), Math.sqrt(1 - d * d), d * Math.sin(a));
      this.press.uniformsNeedUpdate = true;
      r.setRenderTarget(this.hits); r.clear(); r.render(scene, this.flat);
      this.add.set({ t: this.hits.texture }).draw(r, this.sum);
    }
    r.setRenderTarget(null);
    r.autoClear = auto;
    this.ready = true;
  }
  dispose() { this.hits.dispose(); this.sum.dispose(); this.press.dispose(); this.add.dispose(); }
}
