/** The game's hangar from a camera of a screenshot: node scripts/look-level.mjs <vehicle> <name> <x,y,z,yaw,pitch,focal length for 3440 wide> [width] [height] [sharp|-] [installed skin]
 *  Places are in the aircraft's own axes: x ahead, y up, z to its right. */
import { writeFileSync } from "node:fs";
import { openApp, SHOTS } from "./_app.mjs";
const [id = "f-4ej", name = "level", from = "18.6391,1.6941,-9.3182,2.6296,-0.0981,3191", w = "1200", h = "502", sharp = "", skin = ""] = process.argv.slice(2);
const { browser, page, problems, wait } = await openApp({ width: Number(w), height: Number(h) });
try {
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  await page.evaluate(() => window.app.setState({ look: "game", screen: "projects", viewing: null, lighting: "day" })); await wait(300);
  const info = await page.evaluate(async ({ id, c, w, h, sharp, skin, api, hangar }) => {
    const v = window.app.getState().vehicles.find((x) => x.id === id), s = window.stage, t = performance.now();
    s.pause(false);
    if (hangar) (await import(performance.getEntriesByType("resource").map((e) => e.name).find((n) => /airfield\.ts/.test(n)))).chooseHangar(hangar);
    let base = null;
    if (skin) { const r = await (await fetch(`${api}/skin_map?${encodeURIComponent(JSON.stringify({ id: skin, vehicle: id }))}`, { method: "POST" })).json(); base = { skin, files: Object.fromEntries(r.map((f) => [f.from, f.to])) }; }
    await s.load({ model: v.model, base, layers: [] }, { preview: true });
    const aircraft = Math.round(performance.now() - t);
    await s.floor.done;
    for (let i = 0, was = -1; i < 60; i++) { const n = s.renderer.info.memory.textures; if (n === was && i > 4) break; was = n; await new Promise((r) => setTimeout(r, 250)); }
    const level = Math.round(performance.now() - t);
    for (let i = 0; i < 100 && !s.floor.level.carts.children.length; i++) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 500));
    const cam = s.camera, [x, y, z, yaw, pitch, f] = c;
    cam.fov = (2 * Math.atan((3440 * h) / w / 2 / f) * 180) / Math.PI;
    cam.position.set(x, y, z);
    s.orbit.minDistance = 0; s.orbit.maxDistance = 1e4; s.orbit.maxPolarAngle = Math.PI;
    s.orbit.target.set(x + Math.cos(pitch) * Math.cos(yaw) * 20, y + Math.sin(pitch) * 20, z + Math.cos(pitch) * Math.sin(yaw) * 20);
    cam.near = 0.1; cam.far = 4000; cam.updateProjectionMatrix(); s.orbit.update();
    if (sharp && s.lens) { await s.picture(16, 16); const was = s.lens.shoot; s.lens.shoot = function (r, a, b, c, d, _near, _far, _size, q) { return was.call(this, r, a, b, c, d, 0, 1e5, 1e-6, q); }; }
    const b = await s.picture(w, h); let out = ""; for (let i = 0; i < b.length; i += 8192) out += String.fromCharCode(...b.subarray(i, i + 8192));
    const L = s.floor.level;
    return { png: btoa(out), aircraft, level, stats: L.stats, memory: { textures: Math.round(L.memory.textures / 1e6), geometry: Math.round(L.memory.geometry / 1e6) }, drawn: { ...s.renderer.info.render }, gpu: { ...s.renderer.info.memory }, programs: s.renderer.info.programs.length };
  }, { id, c: from.split(",").map(Number), w: Number(w), h: Number(h), sharp: sharp === "sharp", skin, api: `http://127.0.0.1:${process.env.HANGAR_PORT ?? 8517}/api`, hangar: process.env.LOOK_HANGAR ?? "" });
  writeFileSync(`${SHOTS}${name}.png`, Buffer.from(info.png, "base64"));
  console.log(JSON.stringify({ ...info, png: undefined }), "\n" + (problems.slice(0, 12).map((p) => p.slice(0, 900)).join("\n") || "no problems"));
} finally { await browser.close(); }
