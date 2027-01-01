/** Layers, blending, finish, patterns and brush helpers, through the interface and down to the pixels. */
import { check, finish, openApp } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp({ width: 1500, height: 940 });
const st = (fn, arg) => page.evaluate(fn, arg);
const px = (which = "out") => st((which) => { const s = window.stage, p = s.pieces.filter((q) => q.canvas && q.set.role === "body").sort((a, b) => b.set.area - a.set.area)[0], c = p.canvas, t = which === "surface" ? p.normals : c[which]; if (!t) return null; const uv = p.set.geometry.getAttribute("uv"), wheels = p.set.parts.filter((q) => /wh?eel/.test(q.node)), I = p.set.geometry.index.array.filter((_, i) => !wheels.some((q) => i >= q.start && i < q.start + q.count)), b = new Uint8Array(4), out = []; for (let i = 0; i < 40; i++) { const k = Math.floor((I.length / 3) * (i / 40)) * 3, u = (uv.getX(I[k]) + uv.getX(I[k + 1]) + uv.getX(I[k + 2])) / 3, v = (uv.getY(I[k]) + uv.getY(I[k + 1]) + uv.getY(I[k + 2])) / 3; s.renderer.readRenderTargetPixels(t, Math.floor(u * c.size), Math.floor(v * c.size), 1, 1, b); out.push([...b]); } return out; }, which);
const names = () => page.$$eval(".layer .layer-pick[aria-label]", (e) => e.map((x) => x.getAttribute("aria-label")));
const near = (a, b, d = 2) => a.every((p, i) => p.every((v, k) => Math.abs(v - b[i][k]) <= d));
try {
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  await st(() => window.app.getState().open(window.app.getState().vehicles.find((v) => v.id === "f_16a_block_10"), null, "Layers"));
  await page.waitForSelector(".editor"); await wait(200); await settled(); await wait(300);
  const stock = await px(), relief = await px("surface");

  // Plain colour, no panel lines: exact values are known.
  await page.click(".add-button"); await page.click(".add-menu > button:nth-of-type(5)"); await wait(200);
  await st(() => { const a = window.app.getState(); a.patch(a.selected, { colors: ["#8040c0"], detail: 0 }); }); await wait(200);
  check("a plain colour covers exactly", near(await px(), stock.map((p) => [128, 64, 192, p[3]])));
  const blend = async (label) => { await page.click(".select-button"); await st((l) => [...document.querySelectorAll(".select-list button")].find((b) => b.textContent === l).click(), label); await wait(250); return px(); };
  const f = [128 / 255, 64 / 255, 192 / 255];
  check("Darken multiplies", near(await blend("Darken"), stock.map((p) => [...f.map((c, k) => c * p[k]), p[3]])));
  check("Lighten screens", near(await blend("Lighten"), stock.map((p) => [...f.map((c, k) => 255 - (1 - c) * (255 - p[k])), p[3]])));
  check("Overlay keeps light and dark", near(await blend("Overlay"), stock.map((p) => [...f.map((c, k) => { const u = p[k] / 255; return 255 * (u < 0.5 ? 2 * u * c : 1 - 2 * (1 - u) * (1 - c)); }), p[3]])));
  await blend("Normal");

  await page.click(".finishes button:nth-child(6)"); await wait(300);
  const chrome = await px("finished");
  check("chrome sets gloss and metal", chrome.every((p) => p[0] > 240 && p[2] > 250), chrome[0].join(","));
  check("and leaves the surface relief alone", chrome.every((p, i) => p[1] === relief[i][1] && p[3] === relief[i][3]));
  await page.click(".finishes button:nth-child(1)"); await wait(250);
  check("back to the game's finish", (await px("finished")) === null);

  await page.click(".add-button"); await page.click(".add-menu > button:nth-of-type(4)"); await wait(300);
  const seen = new Set();
  for (let i = 2; i <= 7; i++) { await page.click(`.styles button:nth-child(${i})`); await wait(220); await st(() => { const a = window.app.getState(); a.patch(a.selected, { detail: 0 }); }); await wait(150); const c = new Set((await px()).map((p) => p.slice(0, 3).join())); seen.add([...c].sort().join("|")); check(`pattern ${i - 1} uses more than one colour`, c.size > 1, c.size); }
  check("the six patterns differ", seen.size === 6);

  // Drag the pattern (top row) under the plain colour.
  const before = await names(), rows = await page.$$(".layer .layer-pick[aria-label]"), a = await rows[0].boundingBox();
  await page.mouse.move(a.x + 90, a.y + 30); await page.mouse.down(); await page.mouse.move(a.x + 92, a.y + 60, { steps: 5 }); await page.mouse.move(a.x + 92, a.y + 92, { steps: 5 }); await shot("70-dragging"); await page.mouse.up(); await wait(300);
  const after = await names();
  check("dragging changes the order", after.join() === [...before].reverse().join(), `${before} -> ${after}`);
  check("and the picture", near(await px(), stock.map((p) => [128, 64, 192, p[3]])));
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control"); await wait(250);
  check("one undo puts the order back", (await names()).join() === before.join());

  const first = (await page.$$(".layer .layer-pick[aria-label]"))[0];
  await first.click({ count: 2 }); await page.waitForSelector(".layer-rename"); await page.type(".layer-rename", "Night scheme"); await page.keyboard.press("Enter"); await wait(150);
  check("double-click renames", (await names())[0] === "Night scheme", (await names())[0]);
  await st(() => document.querySelectorAll('.layer-mini[aria-label="Lock"]')[0].click()); await wait(100);
  await page.keyboard.press("Delete"); await wait(150);
  check("a locked layer survives Delete", (await names()).length === 2);

  // Shift draws a straight line from the end of the last stroke.
  await page.keyboard.press("b"); await st(() => { window.stage.view("top"); window.app.setState((s) => ({ brush: { ...s.brush, steady: 0, radius: 0.08 } })); }); await wait(300);
  const b = await st(() => { const r = window.stage.host.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height }; });
  await page.mouse.move(b.x - 60, b.y + b.h * 0.1); await page.mouse.down(); await page.mouse.up(); await wait(100);
  await page.keyboard.down("Shift"); await page.mouse.move(b.x - 90, b.y + b.h * 0.19); await page.mouse.down(); await page.mouse.up(); await page.keyboard.up("Shift"); await wait(200);
  const line = await st(() => window.app.getState().project.layers.filter((l) => l.kind === "paint").at(-1).strokes.at(-1).points);
  const pts = []; for (let i = 0; i < line.length; i += 6) pts.push([line[i], line[i + 2]]);
  const [p, q] = [pts[0], pts.at(-1)], L = Math.hypot(q[0] - p[0], q[1] - p[1]), bend = Math.max(...pts.map((r) => Math.abs((q[0] - p[0]) * (p[1] - r[1]) - (p[0] - r[0]) * (q[1] - p[1])) / L));
  check("Shift draws a straight line", pts.length > 5 && bend < 0.03, `${L.toFixed(2)} m, off by ${(bend * 100).toFixed(1)} cm`);
} catch (e) { check(`ran to the end: ${e.message}`, false); await shot("x-layers"); }
finish(problems);
await browser.close();
