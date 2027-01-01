import { BufferAttribute, BufferGeometry, HalfFloatType, LinearFilter, Mesh, NoBlending, OrthographicCamera, Scene, ShaderMaterial, WebGLRenderTarget, type IUniform, type WebGLRenderer } from "three";

const TRIANGLE = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const FLAT = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

/** One step over the whole picture. `u` runs from 0,0 at the lower left to 1,1. */
export class Pass {
  private scene = new Scene();
  readonly material: ShaderMaterial;
  readonly mesh: Mesh;
  constructor(fragmentShader: string, uniforms: Record<string, IUniform>, options: Partial<ShaderMaterial> = {}) {
    this.material = new ShaderMaterial({ depthTest: false, depthWrite: false, blending: NoBlending, uniforms, fragmentShader, vertexShader: "varying vec2 u; void main() { u = position.xy * .5 + .5; gl_Position = vec4(position.xy, 1., 1.); }", ...options });
    this.mesh = new Mesh(TRIANGLE, this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }
  set(values: Record<string, unknown>) { for (const k in values) this.material.uniforms[k].value = values[k]; return this; }
  draw(r: WebGLRenderer, to: WebGLRenderTarget | null) { r.setRenderTarget(to); r.render(this.scene, FLAT); }
  dispose() { this.material.dispose(); }
}

export const target = (options: ConstructorParameters<typeof WebGLRenderTarget>[2] = {}) => new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, ...options });
export const fit = (t: WebGLRenderTarget, w: number, h: number) => { if (t.width !== w || t.height !== h) t.setSize(w, h); };
/** Uniforms by name, all empty to begin with. */
export const names = (list: string): Record<string, IUniform> => Object.fromEntries(list.split(" ").map((n) => [n, { value: null }]));

/** From the depth buffer back to metres. */
export const METRES = "uniform sampler2D tDepth; uniform vec2 uPlanes; float metres(vec2 p) { float z = textureLod(tDepth, p, 0.).r; return uPlanes.x * uPlanes.y / (uPlanes.y - z * (uPlanes.y - uPlanes.x)); }";
