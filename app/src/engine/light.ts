import { BackSide, BoxGeometry, Color, Mesh, MeshBasicMaterial, PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, type WebGLRenderer } from "three";

export type Lighting = "studio" | "day" | "dusk";
/** What each look opens with: the War Thunder one with the light of the game's own hangar. */
export const FIRST_LIGHT: Record<"house" | "game", Lighting> = { house: "studio", game: "day" };

/** Each preset is a small room of lamps or a sky, baked into a reflection map. No image files. */
const PRESET: Record<Lighting, { sky: [string, string, string]; sun: [number, number, number]; key: number; keyColor: string; env: number; back: string }> = {
  studio: { sky: ["#0b0b10", "#1c1b24", "#07070a"], sun: [4, 7, 5], key: 1.45, keyColor: "#fbf8ff", env: 1, back: "#000000" },
  day: { sky: ["#4f86c6", "#cfe0ee", "#5b5a52"], sun: [5, 8, 6], key: 2.8, keyColor: "#fff1dc", env: 0.95, back: "#8fa9bf" },
  dusk: { sky: ["#1f2a44", "#e08a56", "#1a1614"], sun: [8, 2, 4], key: 2.6, keyColor: "#ffb27a", env: 0.9, back: "#2a2529" },
};

export function environment(renderer: WebGLRenderer, which: Lighting) {
  const p = PRESET[which];
  const scene = new Scene();
  scene.add(new Mesh(new SphereGeometry(50, 48, 24), new ShaderMaterial({
    side: BackSide,
    uniforms: { top: { value: new Color(p.sky[0]) }, mid: { value: new Color(p.sky[1]) }, low: { value: new Color(p.sky[2]) } },
    vertexShader: "varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: "varying vec3 d; uniform vec3 top, mid, low; void main(){ float y = normalize(d).y; vec3 c = y > 0. ? mix(mid, top, pow(y, .55)) : mix(mid, low, pow(-y, .3)); gl_FragColor = vec4(c, 1.); }",
  })));
  const lamp = (x: number, y: number, z: number, w: number, h: number, d: number, v: number) => {
    const m = new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial({ color: new Color(v, v, v) }));
    m.position.set(x, y, z);
    scene.add(m);
  };
  if (which === "studio") {
    // A long softbox down each side and hangar tubes overhead: both flanks get the same light.
    for (const side of [1, -1]) lamp(2, 8, 17 * side, 30, 6, 0.4, 3.2);
    for (let i = -2; i <= 2; i++) lamp(i * 7, 17, 0, 1.1, 0.3, 22, 4.5);
    lamp(0, -14, 0, 30, 0.3, 20, 0.5);
  }
  const gen = new PMREMGenerator(renderer);
  const target = gen.fromScene(scene, 0.02);
  gen.dispose();
  scene.traverse((o) => { if (o instanceof Mesh) { o.geometry.dispose(); o.material.dispose(); } });
  return { target, sun: p.sun, key: p.key, keyColor: p.keyColor, intensity: p.env, back: which === "studio" ? new Color(p.back) : target.texture };
}
