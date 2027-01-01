/** Paint, export, reopen the exported skin from the library, compare, delete. Refuses to run against a real install. */
import { check, finish, openApp } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp();
const st = (fn, arg) => page.evaluate(fn, arg);
try {
  const game = await st(() => window.app.getState().status?.game ?? new Promise((r) => { const off = window.app.subscribe((s) => s.status && (off(), r(s.status.game))); }));
  if (!/hangar-testgame/i.test(game)) throw new Error(`this check deletes a skin and must run on the stand-in, not ${game}`);
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  const plane = await st(() => window.app.getState().vehicles.find((v) => v.id === "f_16a_block_10"));
  await st((v) => window.app.getState().open(v, null, "Check skin"), plane);
  await page.waitForSelector(".editor");
  await wait(150);
  await settled();

  // Repaint everything, letter the left side of the tail through the dialog, and brush both wings from above.
  await st(() => window.app.setState((s) => ({ brush: { ...s.brush, color: "#23405e", radius: 0.35, mirror: true } })));
  await page.click('.rail button[aria-label="Repaint all of it"]');
  await st(() => window.stage.view("left"));
  await wait(500);
  await page.click('.rail button[aria-label="Add lettering"]');
  await page.type(".dialog input", "RF-316 Test");
  await page.click(".dialog .color-chip");
  await page.click('.dialog .color-swatches button[aria-label="#f2f2ee"]');
  await shot("5-lettering-dialog");
  await page.keyboard.press("Escape").catch(() => {});
  if (!(await page.$(".dialog"))) throw new Error("Escape on the colour field closed the whole dialog");
  await page.click(".dialog .primary");
  await page.waitForFunction(() => window.app.getState().project.layers.some((l) => l.text), { timeout: 8000 });
  await wait(600);
  await shot("6-lettering");

  const drag = await st(() => { const s = window.stage, l = s.layers.find((x) => x.text), c = s.toScreen(s.placement() && new (s.camera.position.constructor)(...l.position)); const r = s.host.getBoundingClientRect(); return { x: c.x + r.left, y: c.y + r.top, from: l.position }; });
  await page.mouse.move(drag.x, drag.y); await page.mouse.down();
  await page.mouse.move(drag.x - 60, drag.y, { steps: 6 }); await page.mouse.move(drag.x - 150, drag.y + 4, { steps: 8 }); await page.mouse.up();
  await wait(300);
  const to = await st(() => window.app.getState().project.layers.find((x) => x.text).position);
  check("lettering follows the pointer when dragged", Math.abs(to[0] - drag.from[0]) > 0.3, `${drag.from.map((v) => v.toFixed(2))} -> ${to.map((v) => v.toFixed(2))}`);
  await st(() => { const l = window.app.getState().project.layers.find((x) => x.text); window.app.getState().patch(l.id, { mirror: true, width: 2.4, finish: "chrome" }); });

  await st(() => window.stage.view("top"));
  await wait(500);
  await page.keyboard.press("b");
  const w = await st(() => { const r = window.stage.host.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height }; });
  await page.mouse.move(w.x - w.h * 0.12, w.y + w.h * 0.12); await page.mouse.down();
  await page.mouse.move(w.x - w.h * 0.09, w.y + w.h * 0.22, { steps: 10 }); await page.mouse.up();
  await st(() => window.app.setState((s) => ({ brush: { ...s.brush, color: "#e6b31e" } })));
  await page.mouse.move(w.x - w.h * 0.17, w.y + w.h * 0.12); await page.mouse.down();
  await page.mouse.move(w.x - w.h * 0.14, w.y + w.h * 0.22, { steps: 10 }); await shot("7-both-wings"); await page.mouse.up();
  await wait(300);
  const both = await st(() => { const s = window.app.getState().project.layers.find((l) => l.kind === "paint").strokes[0]; return { mirror: s.mirror, z: s.points[2] }; });
  check("the stroke is mirrored", both.mirror, `z ${both.z.toFixed(2)}`);

  const sample = () => st(() => {
    const s = window.stage, p = s.pieces.filter((q) => q.canvas && q.set.role === "body").sort((a, b) => b.set.area - a.set.area)[0], uv = p.set.geometry.getAttribute("uv"), I = p.set.geometry.index.array, tris = [], out = [];
    // Middles of the 500 largest triangles: well inside the panels.
    for (let i = 0; i < I.length; i += 3) { const [a, b, c] = [I[i], I[i + 1], I[i + 2]]; tris.push([Math.abs((uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) - (uv.getX(c) - uv.getX(a)) * (uv.getY(b) - uv.getY(a))), (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3, (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3]); }
    for (const [, u, v] of tris.sort((a, b) => b[0] - a[0]).slice(0, 500)) { const c = s.painter.colorAt(p.canvas, u, v); out.push([1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16))); }
    return out;
  });
  const painted = await sample();
  await page.click(".bar .primary");
  await page.waitForSelector(".dialog .segments");
  await shot("8-export");
  await page.click(".dialog .segments button:nth-child(2)");
  const t0 = Date.now();
  await page.click(".dialog .primary");
  await page.waitForFunction(() => document.querySelector(".dialog b.mono") || document.querySelector(".notice[data-bad=true]"), { timeout: 40000 });
  check("export finished", !!(await page.$(".dialog b.mono")), `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await shot("9-exported");
  await page.click(".dialog .primary");
  await page.click(".back");
  await page.waitForSelector(".cards", { timeout: 8000 });
  await wait(500);
  await shot("10-projects");

  check("the aircraft wears what was made for it", (await st(() => { const a = window.app.getState(); return a.worn("f_16a_block_10").skin?.id; })) === "Check_skin");
  await page.click("nav button:nth-child(3)");
  await page.waitForSelector(".tile");
  const row = await st(() => [...document.querySelectorAll(".tile")].findIndex((r) => r.dataset.id === "Check_skin"));
  check("the new skin is in the library", row >= 0);
  await st((i) => document.querySelectorAll(".skin-open")[i].click(), row);
  await wait(400);
  await settled();
  await wait(500);
  await shot("11-library");
  const back = await sample();
  const off = painted.map((p, i) => Math.max(...p.map((v, k) => Math.abs(v - back[i][k])))).sort((a, b) => a - b);
  check("the exported texture matches what was painted", off[Math.floor(off.length * 0.95)] <= 24, `median ${off[off.length >> 1]}, 95th percentile ${off[Math.floor(off.length * 0.95)]} of 255`);

  const files = await st(async () => { const r = await fetch(`http://127.0.0.1:8517/api/skin?${encodeURIComponent(JSON.stringify({ id: "Check_skin" }))}`, { method: "POST" }); return (await r.json()).files.map((f) => f.name).sort(); });
  const map = await st(async () => { const r = await fetch(`http://127.0.0.1:8517/api/skin_map?${encodeURIComponent(JSON.stringify({ id: "Check_skin", vehicle: "f_16a_block_10" }))}`, { method: "POST" }); return (await r.json()).map((m) => m.from).sort(); });
  check("colour and finish are both written and both named in the .blk", files.includes("f_16a_block_10_c.dds") && files.includes("f_16a_block_10_n.dds") && map.join() === "f_16a_block_10_c,f_16a_block_10_n", files.join(" "));

  const count = await st(() => window.app.getState().skins.length);
  await st((i) => document.querySelectorAll(".tile .box")[i].click(), row);
  await page.click(".marked .danger");
  await page.waitForSelector(".review");
  await shot("12-delete");
  await page.click(".dialog .danger");
  await page.waitForFunction((n) => window.app.getState().skins.length === n - 1, { timeout: 8000 }, count);
  check("deleting removes exactly that skin", !(await st(() => window.app.getState().skins.some((s) => s.id === "Check_skin"))), `${count} -> ${count - 1}`);
} catch (e) { check(`ran to the end: ${e.message}`, false); await shot("x-export-failed"); }
finish(problems);
await browser.close();
