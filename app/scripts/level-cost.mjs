/** What the surroundings cost by themselves at full size, and whether they give everything back: node scripts/level-cost.mjs [vehicle] [hangar] */
import { check, finish, openApp } from "./_app.mjs";
const [vehicle = "f-4ej", hangar = "hangar"] = process.argv.slice(2);
const { browser, page, problems, wait } = await openApp({ width: 600, height: 300 });
await page.waitForSelector(".row, .slot", { timeout: 20000 }); await wait(500);
await page.evaluate(() => window.stage?.pause(true));
const r = await page.evaluate(async ({ vehicle, hangar }) => {
  // The very copy the page uses: a second one would not know the first one's objects.
  const own = performance.getEntriesByType("resource").map((e) => e.name).find((n) => /\/deps\/three\.js/.test(n)), T = await import(own), { Level } = await import("/src/engine/level.ts");
  const g = new T.WebGLRenderer({ antialias: false }), W = 3440, H = 1440, scene = new T.Scene(), sun = new T.DirectionalLight("#fff", 1.6), cam = new T.PerspectiveCamera(26, W / H, 0.1, 4000), to = new T.WebGLRenderTarget(W, H, { type: T.HalfFloatType });
  sun.position.set(30, 60, 40); scene.add(sun, new T.AmbientLight("#fff", 0.3));
  const level = new Level({ hangar, prepare: (o) => g.compileAsync(o, cam, scene) }), t = performance.now(), marks = [];
  scene.add(level.group);
  await level.load(() => marks.push(Math.round(performance.now() - t)));
  level.floor = -0.16; await level.arm(vehicle, 10);
  const px = new Float32Array(4), view = (x, y, z, yaw, pitch) => { cam.position.set(x, y, z); cam.lookAt(x + Math.cos(pitch) * Math.cos(yaw), y + Math.sin(pitch), z + Math.cos(pitch) * Math.sin(yaw)); };
  const time = (n) => { const a = performance.now(); let cpu = 0; for (let i = 0; i < n; i++) { const b = performance.now(); g.setRenderTarget(to); g.render(scene, cam); cpu += performance.now() - b; } g.readRenderTargetPixels(to, 0, 0, 1, 1, px); return [(performance.now() - a) / n, cpu / n].map((v) => +v.toFixed(2)); };
  const views = {};
  for (const [name, v] of Object.entries({ "to the hangar": [18.6, 1.7, -9.3, 2.63, -0.1], "to the barrier": [27.8, 0.5, 3.7, 3.25, -0.03], "from above": [-12.4, 5.7, 10.9, -0.68, -0.38], "over the field": [-14, 2, 0, 0, 0] })) { view(...v); time(3); const [ms, cpu] = time(60); views[name] = { ms, cpu, calls: g.info.render.calls, triangles: g.info.render.triangles }; }
  const full = { ...g.info.memory }, stats = { ...level.stats, missing: level.stats.missing.length }, memory = { ...level.memory };
  level.dispose(); g.render(scene, cam);
  const left = { ...g.info.memory, bodies: scene.children.length };
  to.dispose(); g.dispose();
  return { marks, stats, memory, views, full, left };
}, { vehicle, hangar });
console.log(JSON.stringify(r, null, 1));
check("surroundings are in within 5 s", r.stats.ms < 5000, `${r.stats.ms} ms, first of them after ${r.marks[1]} ms`);
check("textures and shapes under 400 MB", r.memory.textures + r.memory.geometry < 4e8, `${Math.round((r.memory.textures + r.memory.geometry) / 1e6)} MB`);
const worst = Math.max(...Object.values(r.views).map((v) => v.ms));
check("a frame of it at 3440 x 1440 under 4 ms", worst < 4, `${worst} ms`);
check("all shapes given back", r.left.geometries <= 1, `${r.left.geometries} of ${r.full.geometries}`);
check("all textures given back", r.left.textures <= 8, `${r.left.textures} of ${r.full.textures}`);
await browser.close();
finish(problems.filter((p) => !/KHR_parallel_shader_compile/.test(p)));
