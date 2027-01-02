/** The readme's picture of a tank being painted: node scripts/look-tank-shop.mjs [width] [height] [vehicle] */
import { openApp } from "./_app.mjs";
const [w = 1920, h = 1080, id = "germ_leopard_2a6"] = process.argv.slice(2);
const { browser, page, problems, settled, shot, wait } = await openApp({ width: Number(w), height: Number(h) }), st = (f, a) => page.evaluate(f, a);
try {
  await page.waitForSelector(".slot", { timeout: 20000 });
  await st(() => window.app.setState({ look: "game", lighting: "day", winter: false }));
  await st((id) => { const a = window.app.getState(); a.open(a.vehicles.find((v) => v.id === id), null, "Splinter"); }, id);
  await page.waitForSelector(".editor"); await wait(300); await settled();
  await page.waitForFunction(() => document.querySelector(".stage").dataset.scene === "whole", { timeout: 60000 });
  await st(async () => {
    const { addCoat, addText } = await import("/src/ui/actions.ts"), a = () => window.app.getState(); addCoat("splinter");
    const coat = a().project.layers.at(-1); a().patch(coat.id, { colors: ["#5d6a52", "#8a8b6c", "#2f3a33", "#a89f7c"], scale: 2.1, seed: 7, detail: 1, finish: "matte" });
    window.app.setState({ selected: null }); await new Promise((r) => setTimeout(r, 400));
    // A number on the skirt, where it is flat.
    const s = window.stage, V = s.camera.position.constructor, meet = (from, way) => { s.ray.set(new V(...from), new V(...way).normalize()); s.ray.firstHitOnly = true; const f = s.ray.intersectObjects(s.pieces.filter((p) => p.canvas && p.visible && p.set.role === "body").map((p) => p.mesh), false)[0]; return f && { p: f.point.clone(), n: (f.normal ?? f.face.normal).clone().normalize(), set: s.pieces.find((p) => p.mesh === f.object).set.key }; };
    await addText({ value: "27", font: "Stencil", color: "#e9e4d2" }); await new Promise((r) => setTimeout(r, 400));
    const n = a().project.layers.find((l) => l.text), at = meet([2.35, 1.16, -6], [0, 0, 1]);
    if (n && at) { if (at.n.z > 0) at.n.negate(); a().patch(n.id, { position: at.p.toArray(), normal: at.n.toArray(), up: [0, 1, 0], width: 0.66, detail: 0.5, mirror: false }); }
    window.app.setState({ selected: null, tool: "brush" });
  });
  await wait(600); await settled();
  await st(() => window.app.setState((s) => ({ brush: { ...s.brush, color: "#c9501f", radius: 0.16, hardness: 0.85, opacity: 1, mirror: false, steady: 0 } })));
  // A band around the barrel, half way through.
  const where = await st(() => { const s = window.stage, r = s.host.getBoundingClientRect(), c = s.camera; c.updateMatrixWorld(); const V = c.position.constructor, at = (x, y, z) => { const p = new V(x, y, z).project(c); return [r.left + ((p.x + 1) / 2) * s.panes.solid, r.top + ((1 - p.y) / 2) * r.height]; }; return [at(-1.7, 1.52, -1.86), at(1.5, 1.45, -1.86)]; });
  await page.mouse.move(...where[0]); await page.mouse.down(); await page.mouse.move(...where[1], { steps: 26 }); await wait(500);
  await st(() => new Promise((ok) => { const t = setInterval(() => { if (!window.stage.dirty.size && window.stage.done >= 16) { clearInterval(t); ok(); } }, 60); setTimeout(ok, 6000); }));
  await shot("shop-tank"); await page.mouse.up();
} catch (e) { console.log("THREW", e.message); await shot("x-shop-tank"); }
console.log(problems.slice(0, 6).join("\n") || "no problems");
await browser.close();
