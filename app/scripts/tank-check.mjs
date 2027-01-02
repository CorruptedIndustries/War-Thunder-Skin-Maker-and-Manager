/** Paint a tank, export it, read what was written, wear it again and compare; then paint over somebody's skin. Refuses to run against a real install.
 *  node scripts/tank-check.mjs [paint|over], both halves without a word. Each starts a browser of its own, so they can also run one after the other on a busy graphics card. */
import { readFileSync } from "node:fs";
import { api, check, finish, openApp } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp({ width: 1280, height: 800 }), st = (f, a) => page.evaluate(f, a);
const half = process.argv[2] ?? "";
const json = async (name, args) => (await api(name, args)).json(), ID = "germ_leopard_2a4", near = (a, b, d) => a.every((v, i) => Math.abs(v - b[i]) <= d);
/** Colours of a tank as it shows, at the middles of its largest triangles, with how much paint is there and how much camouflage the tank's own texture leaves. */
const sample = (texture, n = 1500) => st(async ([texture, n]) => {
  const s = window.stage, p = s.pieces.find((q) => q.canvas?.under && q.set.role === "body" && q.set.texture === texture), g = p.set.geometry, uv = g.getAttribute("uv"), I = g.index.array, all = [];
  const gone = p.set.parts.filter((x) => x.hidden);
  for (let i = 0; i < I.length; i += 3) { if (gone.some((x) => i >= x.start && i < x.start + x.count)) continue; const [a, b, c] = [I[i], I[i + 1], I[i + 2]]; all.push([Math.abs((uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) - (uv.getX(c) - uv.getX(a)) * (uv.getY(b) - uv.getY(a))), (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3, (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3]); }
  // Each texture is read once and whole: a read has to wait for the card, so a thousand small ones take a minute beside a game.
  const r = s.renderer, size = p.canvas.size, out = [], own = s.painter.resample(p.canvas.under.own, size), ground = (s.painter.ground(p.canvas), p.canvas.ground), whole = (t) => { const px = new Uint8Array(size * size * 4); r.readRenderTargetPixels(t, 0, 0, size, size, px); return (u, v) => { const i = (Math.min(size - 1, Math.floor(v * size)) * size + Math.min(size - 1, Math.floor(u * size))) * 4; return [px[i], px[i + 1], px[i + 2], px[i + 3]]; }; };
  const painted = whole(p.canvas.out), under = whole(ground), mask = whole(own);
  for (const [, u, v] of all.sort((a, b) => b[0] - a[0]).slice(0, n)) { const o = painted(u, v), g = under(u, v); out.push({ rgb: [0, 1, 2].map((i) => Math.min(255, o[i] + g[i] * (1 - o[3] / 255))), paint: o[3], own: mask(u, v)[3], ground: g }); }
  own.dispose(); return out;
}, [texture, n]);
/** Every texture that takes paint, in 64 x 64 averages of how much is on it. */
const pixels = () => st(() => { const s = window.stage; return s.pieces.filter((p) => p.canvas && p.unlocked && p.canvas.size >= 512).map((p) => { const n = p.canvas.size, px = new Uint8Array(n * n * 4), sum = new Array(4096).fill(0), k = n / 64; s.renderer.readRenderTargetPixels(p.canvas.out, 0, 0, n, n, px); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = (y * n + x) * 4; sum[Math.floor(y / k) * 64 + Math.floor(x / k)] += (px[i] + px[i + 1] + px[i + 2] + px[i + 3]) / 4 / (k * k); } return { texture: p.set.texture, sum }; }); });
const ready = async () => { await page.waitForSelector(".editor", { timeout: 15000 }); await wait(200); await settled(); };
const exported = async () => {
  await page.click(".bar .primary"); await page.waitForSelector(".dialog .segments"); const names = await st(() => [...document.querySelectorAll(".dialog .review li span:first-child")].map((x) => x.textContent));
  // The smallest size: the form of the files is what matters here.
  await page.click(".dialog .segments button:first-child"); await shot("tank-export"); await page.click(".dialog .primary");
  await page.waitForFunction(() => document.querySelector(".dialog b.mono") || document.querySelector(".notice[data-bad=true]"), { timeout: 45000 });
  const folder = await st(() => document.querySelector(".dialog b.mono")?.textContent ?? ""); check("export finished", !!folder, folder || (await st(() => document.querySelector(".notice").textContent))); await page.click(".dialog .primary"); return { folder, names };
};
const drop = async (id) => {
  let why = "";
  // A file the page has just read may still be open for a moment.
  for (let i = 0; i < 6; i++) { const s = (await json("skins")).find((x) => x.id === id); if (!s?.ours) return; const r = await api("delete_skins", { items: [{ id, signature: s.signature }], permanent: true }), a = await r.text(); if (r.ok && JSON.parse(a).removed.length) return; why = a; await wait(500); }
  console.log("     (could not delete", id, why, ")");
};
/** The middle of the 3D view, in pixels of the page. */
const middle = () => st(() => { const r = window.stage.host.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height }; });
try {
  const { game } = await json("status");
  if (!/hangar-testgame/i.test(game)) throw new Error(`this check writes and deletes skins and must run on the stand-in, not ${game}`);
  // The plates instead of the whole hangar: nothing here looks at the scene.
  await page.waitForSelector(".slot, .row", { timeout: 20000 }); await st(() => window.app.setState({ look: "house" }));
  const all = await st(() => window.app.getState().vehicles), tank = all.find((v) => v.id === ID), stug = all.find((v) => v.id === "germ_stug_iii_ausf_g");
  await st(() => { window.mark = true; });
  if (half !== "over") {
  check("the army is in the catalogue", all.filter((v) => v.kind === "army").length > 1000, all.filter((v) => v.kind === "army").length);
  check("a name the game writes with capitals keeps them for its file, and has its rating", stug?.file === "germ_stug_III_ausf_G" && stug.br[1] > 1, `${stug?.file} ${stug?.br}`);

  await st((v) => window.app.getState().open(v, null, "Check tank"), tank); await ready();
  const f = await st(() => window.app.getState().facts); check("it is measured without its aerials", f.tank && f.height > 2.3 && f.height < 3.1, `${f.length.toFixed(1)} x ${f.span.toFixed(1)} x ${f.height.toFixed(2)} m`);
  check("no cockpit, no wheels to fold and no tape for a tank", await st(() => !document.querySelector(".views .sit") && !document.querySelector('[aria-label="Wheels out"]') && !document.querySelector('.rail [aria-label^="Tape"]')));
  const bare = await sample("leopard_2a4_body_c");
  check("nothing is painted at first", bare.every((p) => p.paint === 0));
  const green = bare.filter((p) => p.own > 245); // ger_camo_bronzegruen
  check("where the tank wears its camouflage it shows that colour", green.length >= 8 && near([0, 1, 2].map((i) => green.reduce((t, p) => t + p.rgb[i], 0) / green.length), [57, 60, 49], 9), `${green.length} places, on average ${[0, 1, 2].map((i) => Math.round(green.reduce((t, p) => t + p.rgb[i], 0) / green.length)).join()}`);

  await st(() => window.app.setState((s) => ({ brush: { ...s.brush, color: "#c23b22", radius: 0.3, hardness: 1, opacity: 1, mirror: false, steady: 0 } })));
  await page.click('.rail button[aria-label="Repaint all of it"]'); await wait(500); await settled();
  const coat = await sample("leopard_2a4_body_c"), full = coat.filter((p) => p.own > 130), worn = coat.filter((p) => p.own < 8);
  check("a repaint covers the camouflage", full.length > 50 && full.every((p) => p.paint > 250 && near(p.rgb, [194, 59, 34], 4)), `${full.length} places`);
  check("and leaves rubber and bare metal alone", worn.length > 10 && worn.every((p) => p.paint < 6), `${worn.length} places`);
  check("the slider says wear, and metal finishes are not offered", await st(() => { const t = document.querySelector(".inspector").textContent; return t.includes("Keep the wear") && !document.querySelector('[data-finish="chrome"]') && !!document.querySelector('[data-finish="gloss"]'); }));
  const hidden = await st(() => window.stage.painted().map((p) => p.texture)); check("the dozer blade nobody sees takes the paint too", hidden.includes("leopard_2a4_blade_c"), hidden.join(" "));

  // A stroke by hand on the side of the turret, then darken everything with a layer that multiplies.
  await st(() => window.stage.view("left")); await wait(300); await page.keyboard.press("b"); await st(() => window.app.setState((s) => ({ brush: { ...s.brush, color: "#1f6fd6", radius: 0.25 } })));
  const box = await middle();
  await page.mouse.move(box.x - box.h * 0.2, box.y); await page.mouse.down(); await page.mouse.move(box.x + box.h * 0.2, box.y + 4, { steps: 12 }); await wait(400); await settled();
  const during = await pixels(); await page.mouse.up(); await wait(400); await settled(); const after = await pixels(), differ = during.map((d, i) => [d.texture, d.sum.reduce((n, v, k) => n + (Math.abs(v - after[i].sum[k]) > 6 ? 1 : 0), 0)]);
  check("a stroke shows the same while it is drawn as afterwards, on every texture", differ.every((d) => d[1] <= 2), differ.map((d) => d.join(" ")).join(", "));
  check("the brush draws on a tank", await st(() => window.app.getState().project.layers.some((l) => l.kind === "paint" && l.strokes.length)));
  const before = await sample("leopard_2a4_body_c");
  await st(async () => { const { addCoat } = await import("/src/ui/actions.ts"); addCoat("solid"); const a = window.app.getState(), l = a.project.layers.find((x) => x.id === a.selected); a.edit((all) => [...all.filter((x) => x !== l), { ...l, colors: ["#808080"], blend: "multiply", detail: 0 }]); }); await wait(500); await settled();
  const dark = await sample("leopard_2a4_body_c"), off = dark.map((p, i) => Math.max(...p.rgb.map((v, k) => Math.abs(v - before[i].rgb[k] * 0.502)))).sort((a, b) => a - b);
  check("multiply darkens what the tank shows, painted or not", off[Math.floor(off.length * 0.95)] < 8, `95th percentile ${off[Math.floor(off.length * 0.95)].toFixed(1)} of 255`);
  await st(() => window.app.getState().undo()); await wait(300); await settled();
  await shot("tank-painted");
  await st(() => window.app.setState({ mode: "flat" })); await wait(500); await shot("tank-flat"); await st(() => window.app.setState({ mode: "3d" }));

  const made = {}; for (const t of ["leopard_2a4_body_c", "leopard_2a4_turret_c"]) made[t] = await sample(t);
  const { folder } = await exported(), dir = `${game}/UserSkins/${folder}`, text = readFileSync(`${dir}/${ID}.blk`, "latin1"), map = await json("skin_map", { id: folder, vehicle: ID });
  check("paint is laid over the tank's own textures, as the game's skins do it", ["body", "turret", "gun", "blade"].every((p) => map.some((r) => r.from === `leopard_2a4_${p}_c` && r.slot === "camo_skin_tex")) && /set_tex\{\r\n {2}from:t="leopard_2a4_body_c\*"\r\n {2}to:t="leopard_2a4_body_c\.dds"\r\n {2}param:t="camo_skin_tex"\r\n\}/.test(text), map.map((r) => r.from + (r.slot ? "+" : "")).join(" "));
  check("the camouflage between the paint comes along", map.some((r) => r.from === "ger_camo_bronzegruen" && !r.slot));
  const dds = readFileSync(`${dir}/leopard_2a4_body_c.dds`); check("with alpha, and every smaller size", dds.toString("latin1", 84, 88) === "DXT5" && dds.readUInt32LE(28) === Math.log2(dds.readUInt32LE(16)) + 1, `${dds.readUInt32LE(16)} px, ${dds.readUInt32LE(28)} sizes`);

  // Worn again from the files alone.
  await st(async ([v, id, map]) => { const { filesOf } = await import("/src/engine/types.ts"); window.app.getState().open(v, { skin: id, files: filesOf(map) }, "Again"); }, [tank, folder, map]); await wait(200); await ready();
  for (const [t, was] of Object.entries(made)) {
    const now = await sample(t), d = now.map((p, i) => Math.max(...p.rgb.map((v, k) => Math.abs(v - was[i].rgb[k])))).sort((a, b) => a - b);
    // Written at half the size, so a place on the edge of a stroke or a chip may differ.
    check(`${t} looks the same from the file`, d[d.length >> 1] <= 6 && d[Math.floor(d.length * 0.9)] <= 24, `median ${d[d.length >> 1].toFixed(0)}, 90th percentile ${d[Math.floor(d.length * 0.9)].toFixed(0)} of 255`);
  }
  await drop(folder);
  }

  // Somebody's skin that both replaces the textures and lies over them.
  const theirs = (await json("skins")).find((s) => s.id === "Leopard_Mon3tr");
  if (half === "paint") console.log("     (only the first half)");
  else if (!theirs) console.log("     (no Leopard_Mon3tr in the stand-in: painting over a skin was not checked)");
  else {
    const map = await json("skin_map", { id: theirs.id, vehicle: ID });
    await st(async ([v, id, map]) => { const { filesOf } = await import("/src/engine/types.ts"); window.app.getState().open(v, { skin: id, files: filesOf(map) }, "Check over"); }, [tank, theirs.id, map]); await wait(200); await ready();
    const was = await sample("leopard_2a4_body_c");
    await st(() => window.stage.view("left")); await wait(300); await page.keyboard.press("b"); const box = await middle(); await page.mouse.move(box.x, box.y); await page.mouse.down(); await page.mouse.move(box.x + 30, box.y, { steps: 5 }); await page.mouse.up(); await wait(400); await settled(); await shot("tank-over");
    const { folder } = await exported(), kept = await json("skin_map", { id: folder, vehicle: ID });
    check("what they put in the textures' place is kept beside the new paint", kept.some((r) => r.from === "leopard_2a4_body_c" && !r.slot && r.to === "leopard_2a4_body_c_under.dds") && kept.some((r) => r.from === "leopard_2a4_body_c" && r.slot), kept.map((r) => r.to + (r.slot ? "+" : "")).join(" "));
    await st(async ([v, id, map]) => { const { filesOf } = await import("/src/engine/types.ts"); window.app.getState().open(v, { skin: id, files: filesOf(map) }, "Again 2"); }, [tank, folder, kept]); await wait(200); await ready();
    const now = await sample("leopard_2a4_body_c"), d = now.map((p, i) => Math.max(...p.rgb.map((v, k) => Math.abs(v - was[i].rgb[k])))).sort((a, b) => a - b);
    check("and the rest of their skin looks as it did", d[d.length >> 1] <= 6, `median ${d[d.length >> 1].toFixed(0)} of 255`);
    await drop(folder);
  }
  check("no skin of this check is left behind", !(await json("skins")).some((s) => /^Check_(tank|over)/.test(s.id)));
} catch (e) {
  // The app starts its page again when the graphics card drops it, which happens beside a game that fills the card.
  const same = await st(() => !!window.mark).catch(() => false);
  check(`ran to the end: ${same ? e.message : `the graphics card dropped the page; run it again with more of the card free (${e.message})`}`, false); await shot("x-tank-failed"); }
for (const t of ["Check_tank", "Check_over"]) await drop(t).catch(() => {});
await st(() => window.app.setState({ screen: "planes", project: null, viewing: null })).catch(() => {});
finish(problems);
await browser.close();
