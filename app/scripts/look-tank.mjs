/** Tanks by themselves: node scripts/look-tank.mjs <name> [house|game] [width] [height] <vehicle>[:<skin>][@<view>]...
 *  A view is one of the editor's (`three-quarter`, `left`, `back`, ...) or a place: `x,y,z>x,y,z/fov`, in metres from the tank's middle on the ground. */
import { writeFileSync } from "node:fs";
import { openApp, SHOTS } from "./_app.mjs";
const [name = "tank", look = "house", w = 1280, h = 720, ...what] = process.argv.slice(2);
const { browser, page, problems, wait } = await openApp({ width: 1204, height: 677 });
try {
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  await page.evaluate((look) => window.app.setState({ look, screen: "projects", viewing: null, lighting: "day" }), look); await wait(300);
  for (const [i, one] of what.entries()) {
    const [, id, skin = "", view = "three-quarter"] = /^([^:@]+)(?::([^@]*))?(?:@(.+))?$/.exec(one);
    const info = await page.evaluate(async ({ id, skin, view, w, h, api }) => {
      const v = window.app.getState().vehicles.find((x) => x.id === id), s = window.stage;
      if (!v) return { none: id };
      const r = skin ? await fetch(`${api}/skin_map?${encodeURIComponent(JSON.stringify({ id: skin, vehicle: id }))}`, { method: "POST" }) : null;
      if (r && !r.ok) return { none: await r.text() };
      const files = r ? Object.fromEntries((await r.json()).map((x) => [x.from + (x.slot ? "@over" : ""), x.to])) : {}, t = performance.now();
      s.pause(true);
      await s.load({ model: v.model, vehicle: id, base: skin ? { skin, files } : null, layers: [] }, { preview: true });
      const loaded = Math.round(performance.now() - t);
      if (s.floor.done) { await s.floor.done; await new Promise((r) => setTimeout(r, 900)); }
      const at = /^([-\d.]+),([-\d.]+),([-\d.]+)>([-\d.]+),([-\d.]+),([-\d.]+)(?:\/([\d.]+))?$/.exec(view);
      if (!at) s.view(view);
      else { const c = s.camera, [x, y, z, a, b, d, fov = 45] = at.slice(1).map((n) => (n === undefined ? undefined : Number(n))), m = s.model, mid = (m.min[0] + m.max[0]) / 2; c.fov = fov; c.position.set(mid + x, m.min[1] + y, z); s.orbit.target.set(mid + a, m.min[1] + b, d); s.orbit.update(); c.lookAt(s.orbit.target); c.updateProjectionMatrix(); }
      const b = await s.picture(w, h); let o = ""; for (let i = 0; i < b.length; i += 8192) o += String.fromCharCode(...b.subarray(i, i + 8192));
      return { png: btoa(o), id, loaded, files, sets: s.pieces.map((p) => `${p.set.role} ${p.set.texture} ${p.canvas?.size ?? 0}`), stands: JSON.stringify(s.stands), place: s.floor.level?.place && +(s.floor.level.place.position[1] - s.floor.land.heightAt(s.floor.level.place.position[0], s.floor.level.place.position[2])).toFixed(3) };
    }, { id, skin, view, w: Number(w), h: Number(h), api: `http://127.0.0.1:${process.env.HANGAR_PORT ?? 8517}/api` });
    if (info.png) writeFileSync(`${SHOTS}tank-${name}-${i}.png`, Buffer.from(info.png, "base64"));
    console.log(i, { ...info, png: undefined });
  }
} catch (e) { console.log("THREW", e.message); }
console.log(problems.slice(0, 8).join("\n") || "no problems");
await browser.close();
