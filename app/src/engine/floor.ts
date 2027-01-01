import { BufferAttribute, BufferGeometry, CanvasTexture, Color, CustomBlending, Group, InstancedBufferAttribute, InstancedMesh, LinearFilter, Matrix4, Mesh, MeshStandardMaterial, OneMinusSrcAlphaFactor, ShaderMaterial, SrcAlphaFactor, Vector2, Vector3, Vector4, ZeroFactor, type IUniform } from "three";

/** One bevelled triangle plate, as stacked triangles of [radius, height] in units of its side. The house ground. */
const SIDE = 104;
const R = SIDE / Math.sqrt(3), GAP = 1.9;
const PLATE: [number, number][] = [[R - GAP, -16], [R - GAP, -2.2], [R - GAP - 4.4, 0], [R - GAP - 13, 0], [R - GAP - 17.5, -4.2]];
const CORE: [number, number][] = [[15, -4.15], [15, -2.4], [12.6, -1.3]];

function stacked(profile: [number, number][]) {
  const at = (r: number, y: number, k: number) => { const a = Math.PI / 2 + (Math.PI * 2 * k) / 3; return [(r * Math.cos(a)) / SIDE, y / SIDE, (-r * Math.sin(a)) / SIDE]; };
  const v: number[] = [];
  for (let i = 1; i < profile.length; i++) for (let k = 0; k < 3; k++) {
    const [a, b, c, d] = [at(...profile[i - 1], k), at(...profile[i - 1], k + 1), at(...profile[i], k + 1), at(...profile[i], k)];
    v.push(...a, ...b, ...c, ...a, ...c, ...d);
  }
  const top = profile.at(-1)!;
  for (let k = 0; k < 3; k++) v.push(...at(...top, k));
  const g = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  return g;
}

const hash = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

/**
 * The ground the aircraft stands on: machined triangle plates, a few of them lit. `level` 0..1 lights them from the
 * middle outwards, which is how loading shows.
 */
export class Floor {
  readonly group = new Group();
  private u: Record<string, IUniform> = { uLevel: { value: 0 }, uRest: { value: 1 }, uReach: { value: 1 }, uMid: { value: new Vector2() }, uOpen: { value: 0 }, uQuiet: { value: 1 }, tShade: { value: null }, uShade: { value: new Vector4() } };
  private meshes: InstancedMesh[] = [];

  constructor(length: number, width: number, y: number, x: number) {
    const side = Math.max(length, width) * 0.115, row = (side * Math.sqrt(3)) / 2, reach = Math.max(length, width) * 1.9;
    this.u.uReach.value = reach;
    this.u.uMid.value.set(x, 0);
    const size = new Vector3(side, side, side);
    const spots: { m: Matrix4; order: number; rest: number }[] = [];
    const cols = Math.ceil(reach / (side / 2)), rows = Math.ceil(reach / row);
    for (let j = -rows; j <= rows; j++) for (let i = -cols; i <= cols; i++) {
      const px = (i * side) / 2, far = Math.hypot(px, j * row);
      if (far > reach) continue;
      const up = (i + j) % 2 === 0, pz = j * row + (up ? row / 6 : -row / 6);
      const lift = (hash(i, j) - 0.5) * side * 0.05 * Math.min(1, far / reach / 0.25);
      const m = new Matrix4().makeRotationY(up ? 0 : Math.PI).scale(size).setPosition(x + px, y + lift, pz);
      spots.push({ m, order: Math.min(1, far / reach + hash(i + 9, j) * 0.18), rest: far > reach * 0.14 && far < reach * 0.6 && hash(i, j + 31) > 0.982 ? 1 : 0 });
    }
    const body = new MeshStandardMaterial({ color: "#141419", roughness: 0.52, metalness: 0.5 });
    const core = new MeshStandardMaterial({ color: "#1b1b20", roughness: 0.4, metalness: 0.4, emissive: new Color("#8b5cf6"), emissiveIntensity: 1 });
    for (const [geometry, material, lit] of [[stacked(PLATE), body, false], [stacked(CORE), core, true]] as const) {
      this.fade(material, lit);
      const mesh = new InstancedMesh(geometry, material, spots.length);
      spots.forEach((s, i) => mesh.setMatrixAt(i, s.m));
      geometry.setAttribute("aOrder", new InstancedBufferAttribute(new Float32Array(spots.flatMap((s) => [s.order, s.rest])), 2));
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
  }

  /** Dissolve into the dark towards the edge, and let single plates light up. */
  private fade(m: MeshStandardMaterial, lit: boolean) {
    // The two materials differ only in what this function writes, which the shader cache cannot see.
    m.customProgramCacheKey = () => `floor-${lit}`;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 aOrder; varying vec2 vOrder; varying vec3 vGround;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvOrder = aOrder; vGround = (instanceMatrix * vec4(position, 1.)).xyz;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uLevel, uRest, uReach, uOpen, uQuiet; uniform vec2 uMid; uniform sampler2D tShade; uniform vec4 uShade; varying vec2 vOrder; varying vec3 vGround;")
        .replace("#include <emissivemap_fragment>", lit ? "float wave = smoothstep(.2, .0, abs(vOrder.x - uLevel)) * step(.001, uLevel) * step(uLevel, 1.19); totalEmissiveRadiance *= max(wave * .9, vOrder.y * uRest * .85);" : "")
        .replace("#include <dithering_fragment>", "#include <dithering_fragment>\nfloat away = length(vGround.xz - uMid) / uReach, there = 1. - smoothstep(.22, .92, away);\nvec2 su = (vGround.xz - uShade.xy) * uShade.zw + .5; float shade = texture2D(tShade, su).a * step(abs(su.x - .5), .5) * step(abs(su.y - .5), .5);\ngl_FragColor.rgb *= (1. - shade * .86) * mix(uQuiet, 1., step(.3, dot(totalEmissiveRadiance, vec3(1.))));\nif (uOpen > .5) gl_FragColor.a = there; else gl_FragColor.rgb *= there;");
    };
  }

  /** Under an open sky the edge turns transparent; in the hangar it turns black. */
  open(on: boolean) {
    this.u.uOpen.value = on ? 1 : 0;
    for (const m of this.meshes) { (m.material as MeshStandardMaterial).transparent = on; (m.material as MeshStandardMaterial).needsUpdate = true; }
  }
  /** How bright the plates are: full when choosing, held back while painting. */
  set quiet(v: number) { this.u.uQuiet.value = v; }
  /** The aircraft's outline, blurred, darkens the plates under it. */
  shadow(image: HTMLCanvasElement, mid: number, scale: number) {
    const c = document.createElement("canvas"), g = c.getContext("2d")!;
    c.width = image.width * 1.4; c.height = image.height * 1.4;
    g.filter = "blur(5px)";
    for (let i = 0; i < 2; i++) g.drawImage(image, image.width * 0.2, image.height * 0.2);
    const t = new CanvasTexture(c);
    t.flipY = false; t.generateMipmaps = false; t.minFilter = LinearFilter;
    this.u.tShade.value = t;
    this.u.uShade.value.set(mid, 0, scale / c.width, scale / c.height);
  }
  set level(v: number) { this.u.uLevel.value = v; }

  dispose() { (this.u.tShade.value as CanvasTexture | null)?.dispose(); for (const m of this.meshes) { m.geometry.dispose(); (m.material as MeshStandardMaterial).dispose(); m.dispose(); } }
}

/** The aircraft's name, as large as the machine and partly behind it. Drawn over the ground, under the aircraft. */
export class Name {
  readonly mesh: Mesh;
  private texture: CanvasTexture;
  private canvas = document.createElement("canvas");
  private wide = 1;
  private m: ShaderMaterial;

  constructor() {
    this.canvas.width = 2048;
    this.canvas.height = 512;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.minFilter = LinearFilter;
    this.texture.generateMipmaps = false;
    this.m = new ShaderMaterial({
      uniforms: { t: { value: this.texture }, box: { value: [0, 0, 1, 1] } }, depthTest: false, depthWrite: false,
      // Kept in the opaque pass on purpose, so that the aircraft can be drawn after it.
      transparent: false, blending: CustomBlending, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor,
      // Letters are not lit by any sky: occlusion must pass them by (see post.ts).
      blendSrcAlpha: ZeroFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
      vertexShader: "uniform vec4 box; varying vec2 u; void main() { u = uv; gl_Position = vec4(box.xy + position.xy * box.zw, 0., 1.); }",
      // Becomes #f4f4f2 once the curve has pressed it.
      fragmentShader: "uniform sampler2D t; varying vec2 u; void main() { float a = texture2D(t, u).r; gl_FragColor = vec4(1.166, 1.166, 1.13, a); }",
    });
    const g = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)).setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2));
    this.mesh = new Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
  }

  async set(text: string) {
    this.mesh.visible = !!text;
    if (!text) return;
    await document.fonts.load('700 300px "Inter"');
    const g = this.canvas.getContext("2d")!, { width, height } = this.canvas;
    g.fillStyle = "#000"; g.fillRect(0, 0, width, height);
    g.font = '700 360px "Inter"';
    g.letterSpacing = "-14px";
    const w = g.measureText(text).width, k = Math.min(1, (width - 40) / w);
    g.font = `700 ${360 * k}px "Inter"`;
    g.letterSpacing = `${-14 * k}px`;
    g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, width / 2, height / 2 + 12);
    this.wide = (w * k) / width;
    this.texture.needsUpdate = true;
  }

  /** Fit the name to a view: at most 84 % of its width, clear of the switches at the edge, and 27 % of its height, above the middle. */
  place(w: number, h: number) {
    const ratio = this.canvas.width / this.canvas.height, half = Math.min(Math.min(0.84, 1 - 150 / w) / this.wide, ((0.27 / 0.52) * h * ratio) / w);
    this.m.uniforms.box.value = [0, 0.36, half, (half * w) / ratio / h];
  }
}
