/** The land by itself or under an aircraft, for judging by eye: node scripts/look-ground.mjs <out name> [json]
 *  { level, stand: [x, y, z], turn, vehicle, skin, camera: [x, y, z], target: [x, y, z], fov, up: true, width, height, detail, show: "color|slopes|smooth|shine|ao|grain" }
 *  Without a camera it looks straight down on `span` metres. */
import { writeFileSync } from "node:fs";
import { openApp, SHOTS } from "./_app.mjs";
const [name = "ground", json = "{}"] = process.argv.slice(2);
const o = { level: "hangar_field_premium", stand: [379.2, 30, -588.8], turn: 10, width: 1200, height: 502, fov: 34, span: 60, detail: 1, lighting: "day", ...JSON.parse(json) };
const { browser, page, problems, wait } = await openApp({ width: 1200, height: 502 });
try {
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  await page.evaluate((lighting) => window.app.setState({ look: "game", screen: "projects", viewing: null, lighting }), o.lighting); await wait(500);
  const info = await page.evaluate(async (o) => {
    const { Ground } = await import("/src/engine/ground.ts"), s = window.stage;
    s.pause(false);
    const g = new Ground(), gl = s.renderer.getContext(), wrong = {};
    // Names the call that the graphics card refused.
    if (o.debug) { while (gl.getError()); for (const k in WebGL2RenderingContext.prototype) { let f; try { f = gl[k]; } catch { continue; } if (typeof f !== "function" || k === "getError") continue; gl[k] = (...a) => { const r = f.apply(gl, a), e = gl.getError(); if (e) { const n = `${k}(${a.map((x) => (typeof x === "object" && x ? x.constructor.name : String(x).slice(0, 40))).join(", ")}) ${e}`; wrong[n] = (wrong[n] ?? 0) + 1; } return r; }; } }
    if (o.vehicle) {
      const v = window.app.getState().vehicles.find((x) => x.id === o.vehicle);
      let base = null;
      if (o.skin) { const { call } = await import("/src/api.ts"), list = await call("skin_map", { id: o.skin, vehicle: o.vehicle }); base = { skin: o.skin, files: Array.isArray(list) ? Object.fromEntries(list.map((r) => [r.from.replace(/\*$/, ""), r.to])) : list }; }
      await s.load({ model: v.model, base, layers: [] }, { preview: true });
      await new Promise((r) => setTimeout(r, 800));
    }
    await g.load({ level: o.level, x: o.stand[0], z: o.stand[2], renderer: s.renderer, detail: o.detail, wet: o.wet, prepare: (x) => s.renderer.compileAsync(x, s.camera, s.scene) });
    await new Promise((r) => setTimeout(r, 100));
    const shaderError = s.renderer.info.programs.filter((p) => p.diagnostics && !p.diagnostics.runnable).map((p) => p.diagnostics.fragmentShader?.log ?? "").join("\n");
    s.scene.traverse((m) => { if (m.isMesh && m.layers.mask !== 2) m.visible = false; });
    window.ground = g;
    const c = s.camera, a = (o.turn * Math.PI) / 180;
    // The aircraft keeps its axes, so the land is turned and moved under it.
    const y = o.vehicle ? g.heightAt(o.stand[0], o.stand[2]) : o.stand[1], cs = Math.cos(a), sn = Math.sin(a), floor = o.vehicle ? s.stands.y : 0;
    g.group.rotation.y = a; g.group.position.set(-(o.stand[0] * cs + o.stand[2] * sn), floor - y, -(-o.stand[0] * sn + o.stand[2] * cs));
    // An aircraft that leans keeps its axes; the world leans under it.
    const world = g.group.parent ?? new (Object.getPrototypeOf(g.group.constructor))();
    if (o.vehicle && s.stands.tilt) { const t = s.stands.tilt, p = s.stands; world.rotation.z = t; world.position.set(p.x - (p.x * Math.cos(t) - p.y * Math.sin(t)), p.y - (p.x * Math.sin(t) + p.y * Math.cos(t)), 0); c.up.set(-Math.sin(t), Math.cos(t), 0); }
    world.add(g.group); s.scene.add(world); s.scene.fog = null; g.group.traverse((m) => m.layers.enableAll?.());
    if (o.show) { const m = g.group.children[0].children.find((m) => m.material.name === "land").material, was = m.onBeforeCompile; m.onBeforeCompile = (x) => { was(x); x.fragmentShader = x.fragmentShader.replace("#include <opaque_fragment>", "outgoingLight = " + ({ color: "lay.color", slopes: "vec3(lay.slope, .5)", smooth: "vec3(landSmooth)", shine: "vec3(landShine)", ao: "vec3(landAo)", grain: "vec3(lay.rest.a * 4.)", wet: "vec3(landWet)" })[o.show] + ";\n#include <opaque_fragment>"); }; m.customProgramCacheKey = () => o.show; m.needsUpdate = true; }
    // Sun, sky and tone curve measured in the pictures of the real thing.
    if (!o.show) {
      const el = (34.5 * Math.PI) / 180, az = (114 * Math.PI) / 180; s.key.position.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).multiplyScalar(40); s.sun?.copy?.(s.key.position); s.key.target.position.set(0, 0, 0); s.key.target.updateMatrixWorld();
      s.key.color.setRGB(1.67, 1.58, 1.28); s.key.intensity = Math.PI; s.scene.environmentIntensity = o.env ?? 0.3; s.ambient.color.setRGB(0.25, 0.3, 0.38); s.ambient.intensity = Math.PI * (o.ambient ?? 0.6); s.top.intensity = s.rake.intensity = 0;
      const sc = s.key.shadow.camera; sc.left = sc.bottom = -16; sc.right = sc.top = 16; sc.near = 1; sc.far = 90; sc.updateProjectionMatrix(); s.key.shadow.mapSize.set(4096, 4096); s.key.shadow.map?.dispose(); s.key.shadow.map = null;
    }
    s.renderer.toneMapping = 0;
    const curve = "vec3 toned(vec3 c) { float a = 1.28, d = a * .98, i = .17, o = .18, w = 5.85, ma = pow(i, a), md = pow(i, d), wa = pow(w, a), wd = pow(w, d), u = (wd - md) * o, k = (wd * ma - wa * md * o) / u, b = (ma - (o * (wd * ma - wa * md * o)) / u) / (md * o); c = max(c, vec3(1e-6)); return min(pow(c, vec3(a)) / (pow(c, vec3(d)) * b + k), vec3(1.)); }";
    const done = new Set();
    if (!o.show) s.scene.traverse((m) => { if (!m.isMesh || !m.visible || done.has(m.material) || !done.add(m.material) || !m.material.onBeforeCompile || m.material.isShaderMaterial) return; const x = m.material, was = x.onBeforeCompile, key = x.customProgramCacheKey(); x.onBeforeCompile = (q, r) => { was.call(x, q, r); q.fragmentShader = q.fragmentShader.replace("void main() {", `${curve}\nvoid main() {`).replace("#include <tonemapping_fragment>", "gl_FragColor.rgb = toned(gl_FragColor.rgb);"); }; x.customProgramCacheKey = () => key + "toned"; x.needsUpdate = true; });
    s.orbit.enabled = false; s.orbit.maxDistance = 1e6; s.orbit.minDistance = 0; c.fov = o.fov; c.near = 0.1; c.far = 12000;
    if (o.camera) { c.position.set(...o.camera); s.orbit.target.set(...o.target); }
    else { c.position.set(0, o.span / 2 / Math.tan((c.fov * Math.PI) / 360), 0.001); s.orbit.target.set(0, 0, 0); }
    s.orbit.enableDamping = false; s.orbit.update(); s.renderer.shadowMap.needsUpdate = true;
    await new Promise((r) => setTimeout(r, 300));
    s.composeDirty?.();
    const r = s.renderer; s.pause(true); r.setPixelRatio(1); r.setSize(o.width, o.height, false); r.setScissorTest(false); r.setViewport(0, 0, o.width, o.height); c.aspect = o.width / o.height; c.clearViewOffset(); c.updateProjectionMatrix(); c.updateMatrixWorld(); c.layers.enableAll();
    s.scene.background = null; r.autoClear = true; if (s.sky) { s.sky.mesh.visible = !o.show; s.sky.look(c, 0); }
    if (o.vehicle && !o.show) g.mirror(r, s.scene, c, [1]);
    for (let i = 0; i < 2; i++) r.render(s.scene, c);
    // How long one picture takes the graphics card: the page waits for it, so the clock is honest.
    let time = null;
    if (o.time) {
      const px = new Uint8Array(4), run = (n, f) => { gl.finish(); const t = performance.now(); for (let i = 0; i < n; i++) { f(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } return +((performance.now() - t) / n).toFixed(2); };
      const all = () => r.render(s.scene, c), land = g.group; run(5, all); time = { all: run(20, all) };
      land.visible = false; time.without = run(20, all); land.visible = true;
      const blades = land.children.find((m) => m.name === "grass"); if (blades) { blades.visible = false; time.noGrass = run(20, all); blades.visible = true; }
      if (o.vehicle) time.mirror = run(20, () => g.mirror(r, s.scene, c, [1]));
      r.render(s.scene, c); time.calls = r.info.render.calls; time.triangles = r.info.render.triangles;
    }
    r.render(s.scene, c);
    const blob = await new Promise((ok) => r.domElement.toBlob(ok, "image/png")), b = new Uint8Array(await blob.arrayBuffer()); let t = ""; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192));
    return { png: btoa(t), T: globalThis.T, time, took: g.took, height: y, error: gl.getError(), wrong, shaderError, tex: s.renderer.info.memory.textures };
  }, o);
  writeFileSync(`${SHOTS}${name}.png`, Buffer.from(info.png, "base64"));
  console.log(JSON.stringify({ ...info, png: 0 }), problems.slice(0, 12).join("\n").slice(0, 3000) || "no problems");
} finally { await browser.close(); }
