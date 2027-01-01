/** Close-ups for judging by eye: seams under a hard-edged stroke, the texture view, parts, day light. */
import { openApp } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp();
const st = (fn, arg) => page.evaluate(fn, arg);
try {
  await page.waitForSelector(".row", { timeout: 20000 });
  await st(() => window.app.getState().open(window.app.getState().vehicles.find((v) => v.id === "f_16a_block_10"), null, "Close"));
  await page.waitForSelector(".editor"); await wait(150); await settled();
  await st(() => window.stage.view("top")); await wait(300);
  await page.keyboard.press("b");
  await st(() => window.app.setState((s) => ({ brush: { ...s.brush, color: "#e6b31e", radius: 0.35, hardness: 1, mirror: true } })));
  const w = await st(() => { const r = window.stage.host.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height }; });
  await page.mouse.move(w.x - w.h * 0.22, w.y + w.h * 0.1); await page.mouse.down();
  await page.mouse.move(w.x - w.h * 0.02, w.y + w.h * 0.2, { steps: 12 }); await page.mouse.up(); await wait(200);
  const near = () => st(() => { const s = window.stage, p = window.app.getState().project.layers[0].strokes[0].points, n = Math.floor(p.length / 12) * 6, V = s.camera.position.constructor; const c = new V(p[n], p[n + 1], p[n + 2]); s.orbit.target.copy(c); s.camera.position.copy(c).add(new V(0.4, 2.6, 0.9)); s.orbit.update(); s.needsDraw = true; });
  await near(); await page.mouse.move(700, 60); await wait(400); await shot("20-seams");
  await st(() => window.app.setState({ mode: "split" })); await wait(600);
  await st(() => window.stage.view("three-quarter")); await wait(400); await shot("21-split");
  await st(() => window.app.setState({ mode: "3d", lighting: "day" })); await page.click(".dock .segments button:nth-child(2)"); await wait(500); await shot("22-day-parts");
} catch (e) { console.log("THREW", e.message); await shot("x-closeup"); }
console.log(problems.slice(0, 8).join("\n") || "no problems");
await browser.close();
