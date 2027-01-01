/** The War Thunder look from the same places as four pictures of the game: node scripts/look-light.mjs [side|front|rear|above|start] [width] [height] [day|studio|dusk] [name] [game|house]
 *  LOOK_HANGAR=hangar_winter for the snowy one. HANGAR_SKIN names an installed skin (its folder); without it the aircraft wears the game's paint. */
import { writeFileSync } from "node:fs";
import { openApp, SHOTS } from "./_app.mjs";
const [which = "side", w = 1204, h = 504, weather = "day", name = which, look = "game"] = process.argv.slice(2);
/** Solved from the pictures: known corners of the model against the pixels they are seen at, within about two pixels of 3440. */
const CAMERAS = {
  side: { of: "f-4ej", position: [18.358, 1.1382, -9.3108], quaternion: [-0.016, 0.8655, 0.0366, 0.4993], fov: 26.23 },
  front: { of: "f-4ej", position: [30.3961, -0.3237, 3.912], quaternion: [-0.0043, 0.6696, -0.0035, 0.7427], fov: 26.01 },
  rear: { of: "t2", position: [-12.3411, 6.2052, 8.671], quaternion: [-0.1782, -0.4704, -0.1186, 0.8561], fov: 29.26 },
  above: { of: "fa_18d_late_malaysia", position: [-12.4346, 5.7126, 10.8641], quaternion: [-0.1764, -0.4226, -0.0719, 0.886], fov: 32.53 },
};
const { browser, page, problems, wait } = await openApp({ width: 1204, height: 504 });
try {
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  await page.evaluate((l, look) => window.app.setState({ look, screen: "projects", viewing: null, lighting: l }), weather, look); await wait(300);
  const cam = CAMERAS[which] ?? null, id = cam?.of ?? "f-4ej", skin = process.env.HANGAR_SKIN ?? "";
  const info = await page.evaluate(async ({ id, skin, cam, w, h, api, hangar }) => {
    const v = window.app.getState().vehicles.find((x) => x.id === id), s = window.stage;
    const map = !skin ? [] : await (await fetch(`${api}/skin_map?${encodeURIComponent(JSON.stringify({ id: skin, vehicle: id }))}`, { method: "POST" })).json(), files = Object.fromEntries((map.ok ?? map).map((r) => [r.from, r.to]));
    s.pause(true);
    if (hangar) (await import(performance.getEntriesByType("resource").map((e) => e.name).find((n) => /airfield\.ts/.test(n)))).chooseHangar(hangar);
    await s.load({ model: v.model, base: skin ? { skin, files } : null, layers: [] }, { preview: true });
    const t0 = performance.now(); if (s.floor.done) await s.floor.done; const map_ms = Math.round(performance.now() - t0);
    await new Promise((r) => setTimeout(r, 900));
    if (cam) {
      const c = s.camera; c.fov = cam.fov; c.position.set(...cam.position); c.quaternion.set(...cam.quaternion); c.updateMatrixWorld();
      const d = c.position.clone().set(0, 0, -1).applyQuaternion(c.quaternion); s.orbit.target.copy(c.position).addScaledVector(d, c.position.length());
    }
    const t = performance.now(), b = await s.picture(w, h); let o = ""; for (let i = 0; i < b.length; i += 8192) o += String.fromCharCode(...b.subarray(i, i + 8192));
    const p = s.camera.position;
    return { png: btoa(o), map_ms, took: { ...s.floor.land?.took }, level: { ...s.floor.level?.stats }, sunk: s.floor.level?.place && +(s.floor.level.place.position[1] - s.floor.land.heightAt(s.floor.level.place.position[0], s.floor.level.place.position[2])).toFixed(3), drawn: s.renderer.info.render.triangles, files: Object.keys(files ?? {}).length, ms: Math.round(performance.now() - t), at: p.toArray().map((x) => +x.toFixed(2)), stands: s.stands };
  }, { hangar: process.env.LOOK_HANGAR ?? "hangar", id, skin, cam, w: Number(w), h: Number(h), api: `http://127.0.0.1:${process.env.HANGAR_PORT ?? 8517}/api` });
  writeFileSync(`${SHOTS}light-${name}.png`, Buffer.from(info.png, "base64"));
  console.log({ ...info, png: 0, stands: JSON.stringify(info.stands).slice(0, 90) }, problems.slice(0, 8).join("\n") || "no problems");
} catch (e) { console.log(e.message, problems.slice(0, 8).join("\n")); }
await browser.close();
