/** Makes skins smaller through the window: what is offered, what is left alone, stopping, and what the files hold afterwards. It makes its own skins in
 *  the stand-in game and removes those again. The old files go to the real Recycle Bin, about 15 MB a run. Refuses to run against a real install. */
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { api, check, finish, openApp } from "./_app.mjs";
const MINE = "Compact_check_", DATE = new Date("2024-03-05T10:00:00Z");

const game = (await (await api("status")).json()).game;
if (!/hangar-testgame/i.test(game ?? "")) throw new Error(`this check changes skins and must run on the stand-in, not ${game}`);
const root = `${game}/UserSkins`, /** Every file of the other skins, with its size and date. Other checks add and remove whole skins meanwhile, which nothing here ever does: those are named, not counted as a fault. */
  others = () => new Map(readdirSync(root, { recursive: true }).filter((n) => !n.startsWith(MINE)).map((n) => { const f = statSync(`${root}/${n}`); return [n, f.isFile() ? `${f.size} ${f.mtimeMs}` : ""]; }));
const clean = () => { for (const n of readdirSync(root)) if (n.startsWith(MINE)) rmSync(`${root}/${n}`, { recursive: true }); };

// Small textures of every kind that matters. 4:1 and narrower, so that even one above 4096 weighs little.
const levels = (w, h) => Array.from({ length: Math.log2(Math.max(w, h)) + 1 }, (_, i) => [Math.max(1, w >> i), Math.max(1, h >> i)]);
const header = (w, h, n, code, masks = [0, 0, 0, 0]) => { const b = Buffer.alloc(128); b.write("DDS "); for (const [at, v] of [[4, 124], [8, 0xa1007], [12, h], [16, w], [28, n], [76, 32], [80, code ? 4 : 0x41], [88, code ? 0 : 32], [92, masks[0]], [96, masks[1]], [100, masks[2]], [104, masks[3]], [108, 0x401008]]) b.writeUInt32LE(v >>> 0, at); if (code) b.write(code, 84); return b; };
/** One colour for each block, and alpha: solid, or a value. */
const packed = (w, h, alpha = 255) => Buffer.concat([header(w, h, levels(w, h).length, "DXT5"), ...levels(w, h).map(([w, h]) => { const nx = Math.ceil(w / 4), ny = Math.ceil(h / 4), b = Buffer.alloc(nx * ny * 16); for (let i = 0; i < nx * ny; i++) { b[i * 16] = b[i * 16 + 1] = alpha; const c = (((i % nx) * 31 / nx) << 11) | ((Math.floor(i / nx) * 63 / ny) << 5) | 9; b.writeUInt16LE(c, i * 16 + 8); b.writeUInt16LE(Math.min(65535, c + 0x0841), i * 16 + 10); b.writeUInt32LE(0xe4e4e4e4, i * 16 + 12); } return b; })]);
/** Strong colour everywhere, and no alpha at all on the left half: what multiplying would turn black. */
const plain = (w, h) => { const b = Buffer.alloc(w * h * 4); for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { b[i] = 200; b[i + 1] = (x * 255) / w; b[i + 2] = (y * 255) / h; b[i + 3] = x < w / 2 ? 0 : 255; } return Buffer.concat([header(w, h, 1, null, [0xff0000, 0xff00, 0xff, 0xff000000]), b]); };
const put = (skin, files) => { const dir = `${root}/${MINE}${skin}`; mkdirSync(dir, { recursive: true }); for (const [name, data] of Object.entries(files)) { writeFileSync(`${dir}/${name}`, data); utimesSync(`${dir}/${name}`, DATE, DATE); } return dir; };
const blk = (o) => `name:t="user"\r\n${Object.entries(o).map(([k, v]) => `\r\nreplace_tex{\r\n  from:t="${k}*"\r\n  to:t="${v}"\r\n}\r\n`).join("")}`, V = "f_16a_block_10";
const code = (file) => { const b = readFileSync(file); return `${b.toString("latin1", 84, 88)} ${b.readUInt32LE(16)}x${b.readUInt32LE(12)}/${b.readUInt32LE(28)}`; };

clean();
const before = others();
const A = put("Uncompressed", { [`${V}.blk`]: blk({ [`${V}_c`]: "body.dds" }), "body.dds": plain(1024, 1024) });
const B = put("Solid", { [`${V}.blk`]: blk({ [`${V}_c`]: "body.dds", [`${V}_n`]: "relief.dds" }), "body.dds": packed(2048, 1024), "relief.dds": packed(1024, 1024, 90) });
const C = put("Wide", { [`${V}.blk`]: blk({ [`${V}_c`]: "body.dds" }), "body.dds": packed(8192, 256, 90) });
const D = put("Sources", { [`${V}.blk`]: blk({ [`${V}_c`]: "body.dds" }), "body.dds": packed(512, 512, 90), "body.psd": Buffer.alloc(3 << 20, 1), "readme.txt": "hello" });
const E = put("Shared", { [`${V}.blk`]: blk({ [`${V}_c`]: "body.dds" }), "body.dds": packed(2048, 1024) });
mkdirSync(`${root}/${MINE}Shared_2`); writeFileSync(`${root}/${MINE}Shared_2/${V}.blk`, blk({ [`${V}_c`]: "body.dds" })); linkSync(`${E}/body.dds`, `${root}/${MINE}Shared_2/body.dds`);
const whole = Object.fromEntries([A, B, C, D, E].map((d) => [d, Object.fromEntries(readdirSync(d).map((f) => [f, readFileSync(`${d}/${f}`)]))])), same = (d, f) => readFileSync(`${d}/${f}`).equals(whole[d][f]);

const { browser, page, problems, settled, shot, wait } = await openApp({ width: 1600, height: 900 });
const st = (fn, arg) => page.evaluate(fn, arg), key = (k) => page.keyboard.press(k), focus = () => st(() => { const e = document.activeElement; return e.dataset.id ?? e.textContent; });
const rows = () => st(() => [...document.querySelectorAll(".saving-rows [data-id]")].map((e) => ({ id: e.dataset.id, on: e.getAttribute("aria-checked") === "true", text: e.innerText.replace(/\s+/g, " ") }))), mine = async () => (await rows()).filter((r) => r.id.startsWith("Compact_check_"));
const reviewed = () => page.waitForSelector(".compact .savings, .compact .extra, .compact .actions .primary", { timeout: 30000 });
/** Nothing cut off, nothing outside the window, and the buttons in sight. */
const fits = () => st(() => { const bad = [], body = document.querySelector(".compact-body"), d = document.querySelector(".dialog").getBoundingClientRect(); if (d.top < 0 || d.bottom > innerHeight || d.left < 0 || d.right > innerWidth) bad.push("the dialog leaves the window");
  for (const e of document.querySelectorAll(".dialog h2, .dialog p, .dialog button, .dialog .mono, .marked button")) { const r = e.getBoundingClientRect(), list = e.closest(".compact-body"); if (!r.width) continue; if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline") bad.push(`cut: ${e.textContent.slice(0, 30)}`); if (!list && e.closest(".dialog") && (r.bottom > d.bottom + 1 || r.right > d.right + 1)) bad.push(`outside: ${e.textContent.slice(0, 30)}`); }
  const last = document.querySelector(".compact .actions").getBoundingClientRect(), list = document.querySelector(".saving-rows")?.getBoundingClientRect(); if (list && list.height < 140) bad.push(`list only ${Math.round(list.height)} high`); if (last.bottom > d.bottom || body && last.top < body.getBoundingClientRect().bottom) bad.push("buttons out of sight"); return bad; });
const open = async () => { await st(() => [...document.querySelectorAll(".marked button")].find((b) => b.textContent === document.documentElement.dataset.compact).click()); await reviewed(); await wait(300); };
/** Never on a skin this check did not make. */
const go = async () => { const all = await rows(); if (!all.length || all.some((r) => !r.id.startsWith(MINE))) throw new Error(`not only its own skins: ${all.map((r) => r.id)}`); await page.click(".compact .primary"); };
const name = async (lang) => { await st((lang) => window.app.setState({ lang }), lang); await wait(150); await st(() => { document.documentElement.dataset.compact = document.querySelectorAll(".marked button")[1].textContent; }); };
try {
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  await st(() => window.app.setState({ screen: "library" }));
  await page.waitForSelector(".tile"); await settled().catch(() => {}); await name("en");
  await shot("70-compact-button"); await open();
  let list = await mine(); const at = (n) => list.find((r) => r.id === `Compact_check_${n}`);
  check("with nothing selected it looks at every skin and offers what can be saved", list.map((r) => r.id.slice(14)).sort().join() === "Solid,Uncompressed" && list.every((r) => r.on), list.map((r) => r.text).join(" | "));
  check("each says why", /Not compressed/.test(at("Uncompressed").text) && /Empty alpha channel/.test(at("Solid").text));
  check("the list fits", !(await fits()).length, (await fits()).join("; ")); await shot("71-compact-review");
  check("the keyboard starts on the button that does it", /^Compact/.test(await focus()), await focus());
  await st(() => document.querySelectorAll(".extra .toggle").forEach((b) => b.click())); await wait(250); list = await mine();
  check("the switches add large textures and leftovers", !!at("Wide") && !!at("Sources") && /Above 4096/.test(at("Wide").text) && (await st(() => document.querySelector(".extra .review").innerText)).includes("body.psd"), list.map((r) => r.id.slice(14)).join());
  check("with both switches it still fits", !(await fits()).length, (await fits()).join("; ")); await shot("72-compact-switches");
  await page.setViewport({ width: 1000, height: 640 }); await wait(300); check("and in a small window", !(await fits()).length, (await fits()).join("; ")); await shot("73-compact-small");
  for (const lang of ["de", "ru", "fr", "pl", "es", "pt", "zh"]) { await name(lang); const bad = await fits(); check(`in ${lang} too`, !bad.length, bad.join("; ")); await shot(`74-compact-small-${lang}`); }
  await name("en"); await page.setViewport({ width: 1600, height: 900 }); await wait(200);
  await st(() => document.querySelector(".saving-rows [data-id]").focus()); const first = await focus(); await key("ArrowDown"); const second = await focus(); await key("Space"); await wait(100);
  check("arrows walk in the list and Space unticks", first !== second && (await rows()).find((r) => r.id === second).on === false, `${first} -> ${second}`); await key("Space");
  await key("Escape"); await wait(200); check("Escape closes it and nothing has changed", !(await page.$(".dialog")) && [A, B, C, D, E].every((d) => Object.keys(whole[d]).every((f) => same(d, f))));

  // Only what is selected, by mouse: everything this check made.
  await st(() => window.app.getState().refreshSkins()); await wait(300);
  await st(() => document.querySelectorAll(".tile").forEach((e) => e.dataset.id.startsWith("Compact_check_") && e.querySelector(".box").click())); await wait(150); await open();
  check("with skins selected it looks at those only", (await rows()).every((r) => r.id.startsWith("Compact_check_")) && (await rows()).length === 2);
  await st(() => document.querySelector('.saving[data-id="Compact_check_Solid"]').click()); await wait(100);
  await go(); await page.waitForSelector(".saved-total", { timeout: 30000 }); await wait(700); await shot("75-compact-done");
  check("what was unticked stays", same(B, "body.dds") && code(`${A}/body.dds`) === "DXT5 1024x1024/11", code(`${A}/body.dds`));
  check("the date stays, so the library keeps its order", statSync(`${A}/body.dds`).mtime.getTime() === DATE.getTime());
  const left = await st(async () => { const a = window.app.getState().skins.find((s) => s.id === "Compact_check_Uncompressed"); return a.bytes; }); check("the library shows the new size", left < 1.5 * (1 << 20), left);
  const px = Buffer.from(await (await api("skin_look", { id: "Compact_check_Uncompressed", name: "body.dds", size: 64 })).arrayBuffer());
  const small = [...px.subarray(16)], ends = (o) => { const c = small[o + 8] | (small[o + 9] << 8); return [(c >> 11) << 3, ((c >> 5) & 63) << 2, (c & 31) << 3]; };
  check("colour under empty alpha is still there in a small size", px.toString("latin1", 8, 12) === "DXT5" && px.readUInt32LE(0) === 64 && ends(0)[2] > 180 && small[0] < 10 && small[1] < 10, `${ends(0)} alpha ${small[0]}`);
  await key("Enter"); await wait(200); check("Enter closes the result", !(await page.$(".dialog")));

  await open(); await st(() => document.querySelectorAll(".extra .toggle").forEach((b) => b.click())); await wait(150); await go(); await page.waitForSelector(".saved-total", { timeout: 30000 }); await wait(500);
  check("solid textures lose the alpha channel, the others keep theirs", code(`${B}/body.dds`) === "DXT1 2048x1024/12" && same(B, "relief.dds"), code(`${B}/body.dds`));
  check("the large one comes down to 4096", code(`${C}/body.dds`) === "DXT5 4096x128/13", code(`${C}/body.dds`));
  check("the source is gone, notes and textures stay", !existsSync(`${D}/body.psd`) && same(D, "body.dds") && same(D, "readme.txt"));
  check("files that share their data are left alone", same(E, "body.dds") && statSync(`${E}/body.dds`).nlink === 2);
  check("nothing is left lying beside them", ![A, B, C, D, E].some((d) => readdirSync(d).some((f) => f.includes(".compact-"))));
  await key("Enter"); await wait(300); await open();
  check("then there is nothing more to save, and it says so", /Nothing to save/.test(await st(() => document.querySelector(".compact").innerText))); await shot("76-compact-nothing"); await key("Escape"); await wait(200);

  // Stop in the middle of a few dozen files.
  clean(); const many = put("Many", { [`${V}.blk`]: blk(Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`x${i}_c`, `x${i}.dds`]))), ...Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`x${i}.dds`, packed(512, 512)])) });
  await st(() => window.app.getState().refreshSkins()); await wait(300); await st(() => document.querySelector('.tile[data-id="Compact_check_Many"] .box').click()); await wait(100); await open();
  await go(); await page.waitForSelector(".compact .fetch-bar + p", { timeout: 5000 }); await page.waitForSelector(".compact .spread .mono", { timeout: 8000 }); await wait(300); const filled = await st(() => document.querySelector(".compact .fetch-bar i").offsetWidth); await shot("77-compact-working"); await key("Escape"); const held = !!(await page.$(".dialog"));
  await st(() => [...document.querySelectorAll(".compact .actions button")].at(-1).click()); await page.waitForSelector(".saved-total", { timeout: 15000 }); await wait(400); await shot("78-compact-stopped");
  const codes = readdirSync(many).filter((f) => f.endsWith(".dds")).map((f) => code(`${many}/${f}`)), n = codes.filter((c) => c.startsWith("DXT1")).length;
  check("the bar moves while it works", filled > 0, filled); check("Escape does not hide work that goes on", held); check("Stop leaves every file whole", codes.length === 24 && codes.every((c) => /^DXT[15] 512x512\/10$/.test(c)) && readdirSync(many).length === 25, `${n} of 24 done`); check("and it did stop", n > 0 && n < 24 && /Stopped/.test(await st(() => document.querySelector(".compact").innerText)), n);
} catch (e) { check(`ran to the end: ${e.message}`, false); await shot("x-compact-failed"); }
await st(() => window.app.setState({ viewing: null })).catch(() => {});
clean();
const now = others(), top = (n) => n.split(/[\\/]/)[0], gone = new Set([...before.keys()].map(top).filter((n) => !now.has(n))), lost = [...before].filter(([n, was]) => now.get(n) !== was && !gone.has(top(n))).map(([n]) => n);
check("the other skins were not touched", before.size > 0 && !lost.length, lost.slice(0, 5).join(", ") || `${before.size} files${gone.size ? `, removed by something else meanwhile: ${[...gone]}` : ""}`);
finish(problems);
await browser.close();
