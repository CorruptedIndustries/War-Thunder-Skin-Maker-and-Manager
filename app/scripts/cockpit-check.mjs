/** The cockpit as somebody uses it: sit down, tape a picture up, flip, rub out, copy across, put it in the game. On the stand-in only. */
import { existsSync, readFileSync } from "node:fs";
import { api, check, finish, openApp } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp({ width: 1500, height: 860 });
const st = (fn, arg) => page.evaluate(fn, arg), made = [];
let stand = "";
const layers = () => st(() => window.app.getState().project.layers.map((l) => ({ id: l.id, kind: l.kind, sets: l.sets, position: l.position, flip: !!l.flip, tip: !!l.tip, erased: l.erased?.length ?? 0, tape: l.tape && { ...l.tape, photo: !!l.tape.photo }, width: l.width, aspect: l.aspect, image: l.image })));
/** Where a layer's middle is on the screen, moved by parts of its width and height. */
const on = (id, dx = 0, dy = 0) => st(([id, dx, dy]) => { const s = window.stage, l = s.layers.find((x) => x.id === id), V = s.camera.position.constructor, n = new V(...l.normal), up = new V(...l.up), c = new V(...l.position).addScaledVector(new V().crossVectors(up, n), dx * l.width).addScaledVector(up, dy * l.width * l.aspect), p = s.toScreen(c), r = s.host.getBoundingClientRect(); return { x: p.x + r.left, y: p.y + r.top }; }, [id, dx, dy]);
/** What the glass shows at a point of the picture: colour multiplied by alpha, and alpha. */
const glass = (id, dx, dy) => st(([id, dx, dy]) => { const s = window.stage, l = s.layers.find((x) => x.id === id), V = s.camera.position.constructor, n = new V(...l.normal), up = new V(...l.up), c = new V(...l.position).addScaledVector(new V().crossVectors(up, n), dx * l.width).addScaledVector(up, dy * l.width * l.aspect), eye = s.seat.eye.clone(), h = s.cast(eye, c.sub(eye).normalize()); s.composeDirty(); const p = s.pieces.find((q) => q.set === h.set), px = new Uint8Array(4), f = (v) => Math.floor((((v % 1) + 1) % 1) * p.canvas.size); s.renderer.readRenderTargetPixels(p.canvas.out, f(h.uv.x), f(h.uv.y), 1, 1, px); return [...px]; }, [id, dx, dy]);
/** A print whose four quarters differ, so that every flip can be told: red, green, blue, yellow. */
const give = (selector) => st(async (selector) => {
  const c = document.createElement("canvas"); c.width = 400; c.height = 600; const g = c.getContext("2d");
  [["#d02020", 0, 0], ["#20a040", 200, 0], ["#2040d0", 0, 300], ["#e0c020", 200, 300]].forEach(([f, x, y]) => { g.fillStyle = f; g.fillRect(x, y, 200, 300); });
  const blob = await new Promise((r) => c.toBlob(r, "image/png")), dt = new DataTransfer(); dt.items.add(new File([blob], "quarters.png", { type: "image/png" }));
  const input = document.querySelector(selector); input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true }));
}, selector);
const named = ([r, g, b, a]) => (a < 40 ? "clear" : r > 150 && g > 120 && b < 90 ? "yellow" : r > 120 && g < 90 && b < 90 ? "red" : g > 110 && r < 90 ? "green" : b > 130 && r < 90 ? "blue" : `${r},${g},${b},${a}`);
const quarters = async (id) => [named(await glass(id, -0.2, 0.2)), named(await glass(id, 0.2, 0.2)), named(await glass(id, -0.2, -0.2)), named(await glass(id, 0.2, -0.2))].join(" ");
const press = async (label) => { await page.evaluate((label) => { const b = [...document.querySelectorAll(".layer-menu button")].find((x) => x.textContent.trim() === label); if (!b) throw new Error(`no ${label} in the menu`); b.click(); }, label); await wait(250); };
const put = async (title) => {
  await st((t) => window.app.getState().rename(t), title);
  await page.click(".bar-end .primary"); await page.waitForSelector(".dialog .review");
  const listed = await st(() => [...document.querySelectorAll(".dialog .review li span:first-child")].map((x) => x.textContent));
  await page.evaluate(() => { const b = [...document.querySelectorAll(".dialog .segments button")].find((x) => x.textContent === "1024") ?? document.querySelector(".dialog .segments button"); b?.click(); });
  await page.click(".dialog .primary"); await page.waitForFunction(() => document.querySelector(".dialog h2")?.textContent === "It is in the game." || window.app.getState().notice?.bad, { timeout: 60000 });
  const folder = await st(() => document.querySelector(".dialog b.mono")?.textContent); made.push(folder);
  await page.click(".dialog .primary");
  return { folder, listed };
};
try {
  const game = await st(() => window.app.getState().status?.game ?? new Promise((r) => { const off = window.app.subscribe((s) => s.status && (off(), r(s.status.game))); }));
  if (!/hangar-testgame/i.test(game)) throw new Error(`this check writes a skin and must run on the stand-in, not ${game}`);
  stand = game;
  await page.waitForFunction(() => window.app.getState().vehicles.length > 100, { timeout: 20000 });
  const open = async (base = null) => { await st((base) => { const a = window.app.getState(); a.open(a.vehicles.find((v) => v.id === "fa_18c_late"), base, "Cockpit check"); }, base); await page.waitForSelector(".editor"); await wait(200); await settled(); };
  await open();

  // A coat outside first, so that the second half can see whether it survives.
  await st(() => window.app.setState((s) => ({ brush: { ...s.brush, color: "#23405e" } })));
  await page.click('.rail button[aria-label="Repaint all of it"]');
  await give('input[data-for="tape"]');
  await page.waitForFunction(() => window.app.getState().project.layers.some((l) => l.tape), { timeout: 40000 });
  await st(() => window.stage.waitForImages()); await wait(600);
  let l = (await layers()).at(-1);
  check("taping a picture sits down in the cockpit by itself", await st(() => window.app.getState().seat === "in"));
  check("and puts it on the glass, white tape across two corners", l.sets.length === 1 && l.sets[0] === "in:empty_glass" && l.tape.color === "white" && l.tape.how === "corners", JSON.stringify(l.sets));
  check("where it shows once", !(await st(() => window.app.getState().shared)));
  check("the right way round", (await quarters(l.id)) === "red green blue yellow", await quarters(l.id));
  check("glass beside it stays clear", named(await glass(l.id, 0.75, 0)) === "clear", String(await glass(l.id, 0.75, 0)));

  const right = async (id) => { const p = await on(id); await page.mouse.click(p.x, p.y, { button: "right" }); await page.waitForSelector(".layer-menu", { timeout: 4000 }); };
  await right(l.id); await shot("cockpit-menu"); await press("Flip left to right");
  check("flipped left to right", (await quarters(l.id)) === "green red yellow blue", await quarters(l.id));
  await right(l.id); await press("Flip upside down");
  check("and upside down", (await quarters(l.id)) === "yellow blue green red", await quarters(l.id));
  await right(l.id); await press("Flip left to right"); await right(l.id); await press("Flip upside down");

  const from = await on(l.id, 0.9, 0.3);
  await page.mouse.move(from.x, from.y); await page.mouse.down({ button: "right" }); await page.mouse.move(from.x - 90, from.y, { steps: 6 }); await page.mouse.up({ button: "right" }); await wait(200);
  check("a right drag turns the head and opens no menu", !(await page.$(".layer-menu")));

  await page.keyboard.press("e"); await st(() => window.app.setState((s) => ({ brush: { ...s.brush, radius: 0.02, hardness: 0.9, opacity: 1, steady: 0 } })));
  const a = await on(l.id, -0.2, 0.2);
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x + 6, a.y + 3, { steps: 4 }); await shot("cockpit-erasing"); await page.mouse.up(); await wait(300);
  const n = (await layers()).length;
  l = (await layers()).find((x) => x.id === l.id);
  check("the eraser cuts into the picture that is selected", l.erased === 1 && named(await glass(l.id, -0.2, 0.2)) === "clear" && named(await glass(l.id, 0.2, -0.2)) === "yellow", await quarters(l.id));
  check("without making a layer of its own", n === 2, `${n} layers`);
  await page.keyboard.press("v");
  await st((id) => { const a = window.app.getState(), x = a.project.layers.find((q) => q.id === id); a.patch(id, { width: x.width * 0.8 }); }, l.id); await wait(250);
  check("the gap goes with the picture", named(await glass(l.id, -0.2, 0.2)) === "clear", await quarters(l.id));
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.press("z"); await page.keyboard.up("Control"); await wait(300);
  check("undo brings it back", (await quarters(l.id)) === "red green blue yellow", await quarters(l.id));

  await right(l.id); await press("Copy to the other side"); await wait(400);
  const pair = (await layers()).filter((x) => x.tape);
  check("a copy of its own on the other side", pair.length === 2 && Math.abs(pair[0].position[2] + pair[1].position[2]) < 1e-6, pair.map((x) => x.position[2].toFixed(2)).join(" "));
  check("readable there too", (await quarters(pair[1].id)) === "red green blue yellow", await quarters(pair[1].id));
  await shot("cockpit-both");

  // A brush stroke on a panel reaches the panel's own texture.
  await page.keyboard.press("b"); await st(() => { window.app.setState((s) => ({ selected: null, brush: { ...s.brush, color: "#e6b31e", radius: 0.012 } })); window.stage.seat.yaw = 0; window.stage.seat.pitch = -32; window.stage.touch(); }); await wait(300);
  const mid = await st(() => { const r = window.stage.host.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(mid.x - 40, mid.y); await page.mouse.down(); await page.mouse.move(mid.x + 60, mid.y + 6, { steps: 10 }); await page.mouse.up(); await wait(300); await shot("cockpit-brush");
  const stroke = await st(() => window.app.getState().project.layers.filter((x) => x.kind === "paint").flatMap((x) => x.strokes)[0]?.sets ?? []);
  check("the brush paints panels, not the glass", stroke.length > 0 && stroke.every((k) => k.startsWith("in:") && k !== "in:empty_glass"), stroke.join(" "));

  const one = await put("Cockpit check one");
  check("the cockpit's textures are in the export", one.listed.includes("empty_glass") && one.listed.includes("fa_18c_late_c"), one.listed.join(" "));
  const dir = `${game}/UserSkins/${one.folder}`, blk = readFileSync(`${dir}/fa_18c_late.blk`, "latin1"), d = readFileSync(`${dir}/empty_glass.dds`);
  check("and in the skin's own file", /from:t="empty_glass\*"/.test(blk));
  check("the glass keeps its transparency", d.toString("latin1", 84, 88) === "DXT5", `${d.toString("latin1", 84, 88)} ${d.readUInt32LE(16)} px`);
  // Alpha of a DXT5 block: two ends, then three bits for each texel. With the first end not above the second, 6 means clear and 7 solid.
  let clear = 0, solid = 0; const w = d.readUInt32LE(16), blocks = (w / 4) ** 2;
  for (let i = 0; i < blocks; i++) {
    const at = 128 + i * 16, [x, y] = [d[at], d[at + 1]], bits = BigInt(`0x${d.toString("hex", at + 2, at + 8).match(/../g).reverse().join("")}`);
    let sum = 0;
    for (let t = 0; t < 16; t++) { const k = Number((bits >> BigInt(t * 3)) & 7n); sum += k === 0 ? x : k === 1 ? y : x > y ? ((8 - k) * x + (k - 1) * y) / 7 : k === 6 ? 0 : k === 7 ? 255 : ((6 - k) * x + (k - 1) * y) / 5; }
    if (sum / 16 < 3) clear++; else if (sum / 16 > 250) solid++;
  }
  check("clear nearly everywhere, solid where the pictures are", clear / blocks > 0.85 && solid / blocks > 0.005, `${((clear / blocks) * 100).toFixed(1)} % clear, ${((solid / blocks) * 100).toFixed(1)} % solid`);

  // Painting over a copy: what nobody touches has to come along.
  const map = await (await api("skin_map", { id: one.folder, vehicle: "fa_18c_late" })).json();
  await page.click(".bar .back"); await page.waitForFunction(() => window.app.getState().screen !== "editor");
  await open({ skin: one.folder, files: Object.fromEntries(map.map((r) => [r.from, r.to])) });
  await give('input[data-for="tape"]');
  await page.waitForFunction(() => window.app.getState().project.layers.some((x) => x.tape), { timeout: 40000 }); await wait(500);
  const two = await put("Cockpit check two"), second = readFileSync(`${game}/UserSkins/${two.folder}/fa_18c_late.blk`, "latin1");
  check("a copy keeps the paint nobody touched", !two.listed.includes("fa_18c_late_c") && /from:t="fa_18c_late_c\*"/.test(second) && readFileSync(`${game}/UserSkins/${two.folder}/fa_18c_late_c.dds`).equals(readFileSync(`${dir}/fa_18c_late_c.dds`)), two.listed.join(" "));
  await page.evaluate(() => window.stage.view("left")); await wait(300);
  check("a view from outside gets up from the seat", await st(() => window.app.getState().seat === "" && window.stage.orbit.enabled));

  // One of the few aircraft without textured glass whose cockpit walls wear the skin of the aircraft.
  await page.click(".bar .back"); await page.waitForFunction(() => window.app.getState().screen !== "editor");
  await st(() => { const a = window.app.getState(); a.open(a.vehicles.find((v) => v.id === "beaufort_mkviii"), null, "Walls"); }); await page.waitForSelector(".editor"); await wait(200); await settled();
  const skin = () => st(() => { const s = window.stage, p = s.pieces.find((q) => q.set.role === "body" && q.canvas), uv = p.set.geometry.getAttribute("uv"), I = p.set.geometry.index.array, out = [], px = new Uint8Array(4); s.composeDirty(); for (let i = 0; i < 300; i++) { const k = Math.floor((I.length / 3) * (i / 300)) * 3, at = (m) => Math.floor((((uv[m](I[k]) + uv[m](I[k + 1]) + uv[m](I[k + 2])) / 3) % 1) * p.canvas.size); s.renderer.readRenderTargetPixels(p.canvas.out, at("getX"), at("getY"), 1, 1, px); out.push([...px].join()); } return out; });
  const plain = await skin();
  await give('input[data-for="tape"]'); await page.waitForFunction(() => window.app.getState().project.layers.some((x) => x.tape), { timeout: 40000 }); await st(() => window.stage.waitForImages()); await wait(700);
  const wall = (await layers()).at(-1); await shot("cockpit-wall");
  check("without textured glass the picture goes on a wall", wall.sets.length === 1 && wall.sets[0] === "in:beaufort_mk_viii_c", wall.sets.join());
  const onWall = (dx, dy) => st(([id, dx, dy]) => { const s = window.stage, l = s.layers.find((x) => x.id === id), V = s.camera.position.constructor, n = new V(...l.normal), up = new V(...l.up), c = new V(...l.position).addScaledVector(new V().crossVectors(up, n), dx * l.width).addScaledVector(up, dy * l.width * l.aspect), eye = s.seat.eye.clone(), h = s.cast(eye, c.sub(eye).normalize()), p = s.shell.find((q) => q.set === h.set)?.like; if (!p) return [0, 0, 0, 0]; const px = new Uint8Array(4), f = (v) => Math.floor((((v % 1) + 1) % 1) * p.canvas.size); s.renderer.readRenderTargetPixels(p.canvas.out, f(h.uv.x), f(h.uv.y), 1, 1, px); return [...px.subarray(0, 3), 255]; }, [wall.id, dx, dy]);
  const four = [await onWall(-0.2, 0.2), await onWall(0.2, 0.2), await onWall(-0.2, -0.2), await onWall(0.2, -0.2)].map(named).join(" ");
  check("the right way round there too", four === "red green blue yellow", four);
  const now = await skin(); check("and leaves the outside of the aircraft alone", now.every((x, i) => x === plain[i]), `${now.filter((x, i) => x !== plain[i]).length} of ${now.length} places differ`);
  check("the export knows the skin has changed", await st(() => window.stage.painted().map((p) => p.texture).join()) === "beaufort_mk_viii_c");
} catch (e) { check(`ran to the end: ${e.message}`, false); await shot("x-cockpit-failed"); }
// Only what this run made, by name, from the stand-in.
for (const id of made.filter(Boolean)) { const s = await (await api("skin", { id })).json(); const r = await api("delete_skins", { items: [{ id, signature: s.signature }], permanent: true }); check(`${id} is gone again`, r.ok && !existsSync(`${stand}/UserSkins/${id}`)); }
finish(problems);
await browser.close();
