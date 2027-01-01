/** The scene of the in-game look, for judging by eye: node scripts/look-scene.mjs [vehicle] [studio|day|dusk] [far|near|top|left|back] [width] [height] */
import { openApp, SHOTS } from "./_app.mjs";
const [id = "f-4ej", weather = "studio", from = "near", w = 1720, h = 720] = process.argv.slice(2);
const { browser, page, problems, wait } = await openApp({ width: Number(w), height: Number(h) });
await page.waitForSelector(".row, .slot", { timeout: 20000 });
await page.evaluate((lighting) => window.app.setState({ look: "game", screen: "projects", viewing: null, lighting }), weather); await wait(300);
const t = Date.now();
const info = await page.evaluate(async ({ id, from, w, h }) => {
  const v = window.app.getState().vehicles.find((x) => x.id === id), s = window.stage;
  s.pause(false);
  await s.load({ model: v.model, base: null, layers: [] }, { preview: true });
  for (let i = 0; i < 400 && s.busy; i++) await new Promise((q) => setTimeout(q, 50));
  await new Promise((r) => setTimeout(r, 700));
  const c = s.camera, o = s.orbit.target, d = c.position.clone().sub(o), len = d.length();
  if (from === "far") c.position.copy(o).add(d.set(1, 0.55, 1).normalize().multiplyScalar(len * 3.6));
  if (from === "top") c.position.copy(o).add(d.set(0.02, 1, 0.02).normalize().multiplyScalar(len * 5));
  if (from === "left") c.position.copy(o).add(d.set(0.4, 0.16, -1).normalize().multiplyScalar(len));
  if (from === "back") c.position.copy(o).add(d.set(-1, 0.2, 0.7).normalize().multiplyScalar(len));
  s.orbit.maxDistance = 1e4; s.orbit.update();
  const b = await s.picture(w, h); let t = ""; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192));
  return { png: btoa(t), things: s.floor.level?.stats.things, tris: s.renderer.info.render.triangles, tex: s.renderer.info.memory.textures };
}, { id, from, w: Number(w), h: Number(h) });
(await import("node:fs")).writeFileSync(`${SHOTS}c-${id}-${weather}-${from}.png`, Buffer.from(info.png, "base64"));
console.log(Date.now() - t, "ms", { ...info, png: 0 }, problems.slice(0, 8).join("\n") || "no problems");
await browser.close();
