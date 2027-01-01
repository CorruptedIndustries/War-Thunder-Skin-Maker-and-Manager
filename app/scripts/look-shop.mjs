/**
 * Pictures for the readme and for posts: painting, adding pictures, and the cockpit with a poster. `PICTURE` names a picture file for the second one; otherwise the pictures put on the aircraft are our own.
 * node scripts/look-shop.mjs [width] [height] [painting|pictures|cockpit]. `pictures` needs a skin on the F/A-18D, so the server that looks at the real folder.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { openApp } from "./_app.mjs";
const [w = 1920, h = 1080] = process.argv.slice(2).map(Number), only = process.argv[4];
const { browser, page, problems, settled, shot, wait } = await openApp({ width: w, height: h }), st = (f, a) => page.evaluate(f, a);
const ready = async () => { await page.waitForSelector(".editor"); await wait(300); await settled(); await page.waitForFunction(() => document.querySelector(".stage").dataset.scene === "whole", { timeout: 45000 }); };
const open = async (id, title) => { await st(([id, title]) => { const a = window.app.getState(); a.open(a.vehicles.find((v) => v.id === id), null, title); }, [id, title]); await ready(); };
await page.waitForFunction(() => window.app?.getState().vehicles.length > 100, { timeout: 20000 });
await st(async () => {
  const { default: mark } = await import("/src/assets/mark.svg?import"), jet = new Image(); jet.src = mark; await jet.decode(); await document.fonts.load('600 100px "Bahnschrift"');
  const file = async (c, name) => new File([await new Promise((r) => c.toBlob(r, "image/png"))], `${name}.png`, { type: "image/png" });
  window.art = {
    // A travel poster: a sun behind mountains, and the aircraft of our own icon. Upright, or lying for a wing.
    north: async (lying) => {
      const [W, H] = lying ? [1500, 1000] : [1000, 1400], c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d"), base = lying ? 250 : 0;
      const sky = g.createLinearGradient(0, 0, 0, H * 0.72); sky.addColorStop(0, "#12324a"); sky.addColorStop(0.55, "#d9683a"); sky.addColorStop(1, "#f6c667"); g.fillStyle = sky; g.fillRect(0, 0, W, H);
      g.fillStyle = "#fbe3a2"; g.beginPath(); g.arc(W * 0.66, 640 - base, 190, 0, 7); g.fill();
      const ridge = (y, high, color, seed) => { g.fillStyle = color; g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W; x += 20) g.lineTo(x, y - base - high * (0.5 + 0.5 * Math.sin(x / 118 + seed)) * (0.6 + 0.4 * Math.sin(x / 47 + seed * 2)) - 14 * Math.sin(x / 13 + seed)); g.lineTo(W, H); g.fill(); };
      ridge(900, 260, "#9a4a3c", 1); ridge(1010, 210, "#5d2f3a", 3.1); ridge(1090, 130, "#2a1d2b", 5.2);
      const long = W * 0.44; g.drawImage(jet, W * 0.1, lying ? 170 : 300, long, long * (jet.height / jet.width));
      g.fillStyle = "#f7efe0"; g.textAlign = "center"; g.font = "600 150px Bahnschrift, Inter"; g.fillText("FLY NORTH", W / 2, H - (lying ? 62 : 138)); if (!lying) { g.font = "400 52px Bahnschrift, Inter"; g.fillText("the view is better up here", W / 2, H - 64); }
      return file(c, "Fly north");
    },
    give: async (made, selector) => { const dt = new DataTransfer(); dt.items.add(await made); const input = document.querySelector(selector); input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true })); },
  };
  /** The camera, and the point it looks at, in the aircraft's own metres. */
  window.look = (from, at) => { const s = window.stage; s.glide = null; s.orbit.target.set(...at); s.camera.position.set(...from); s.orbit.update(); s.camera.updateMatrixWorld(); s.touch(); };
  /** Where a look from `from` along `way` meets the aircraft, and where that is on the screen. */
  window.meet = (from, way) => { const s = window.stage, V = s.camera.position.constructor; s.ray.set(new V(...from), new V(...way).normalize()); s.ray.firstHitOnly = true; const f = s.ray.intersectObjects(s.pieces.filter((p) => p.visible && p.canvas && !p.inside && p.mesh.geometry.boundsTree).map((p) => p.mesh), false)[0]; if (!f) return null; const q = s.toScreen(f.point), r = s.host.getBoundingClientRect(), n = (f.normal ?? f.face.normal).clone().normalize(); if (n.dot(new V(...way)) > 0) n.negate(); return { x: q.x + r.left, y: q.y + r.top, point: f.point.toArray(), normal: n.toArray() }; };
});
const layers = () => st(() => window.app.getState().project.layers.length);

if (!only || only === "painting") {
  await open("fa_18d_late_malaysia", "Tiger");
  // Paint belongs to the aircraft as it flies, flaps straight, so that is how the stripes are measured.
  await st(() => window.app.setState({ wheels: false })); await wait(700);
  await st(async () => {
    const { addCoat } = await import("/src/ui/actions.ts"); addCoat("solid"); const a = window.app.getState(), coat = a.project.layers.at(-1); a.patch(coat.id, { colors: ["#e8871e"], detail: 0.55 });
    const strokes = [], lerp = (p, q, k) => p + (q - p) * k, sets = coat.sets;
    /** One brush stripe that thins out: `way(k)` is a ray onto the aircraft for k from 0 to 1. */
    const stripe = (way, thick, n = 16) => { let last = null; for (let i = 0; i <= n; i++) { const k = i / n, q = window.meet(...way(k)); if (!q || (last && Math.hypot(...q.point.map((v, j) => v - last.point[j])) > 0.7)) { last = null; continue; } if (last) strokes.push({ color: "#14130f", radius: thick * (0.16 + 0.84 * (1 - k) ** 0.8) * (0.86 + 0.14 * Math.sin(k * 9 + thick * 70)), hardness: 0.95, opacity: 1, spray: 0, erase: false, mirror: true, points: [...last.point, ...last.normal, ...q.point, ...q.normal], sets }); last = q; } };
    const down = (x, z) => [[x, 12, z], [0, -1, 0]], round = (x, deg) => { const r = (deg * Math.PI) / 180, y = Math.cos(r), z = Math.sin(r); return [[x, y * 5, z * 5], [0, -y, -z]]; };
    /** Where a wing starts and ends on a line along the aircraft. */
    const edges = (ray, from, to) => { let first = null, last = null; for (let x = from; x > to; x -= 0.03) if (window.meet(...ray(x))) { first ??= x; last = x; } return [first, last]; };
    // Wings and tailplanes: from the front edge back, and between those from the rear edge forward.
    for (const [i, z] of [2.3, 2.95, 3.6, 4.25, 4.9].entries()) { const [f, r] = edges((x) => down(x, z), 1, -4.2); stripe((k) => down(lerp(f - 0.03, lerp(f, r, 0.66), k), z + 0.26 * k + 0.06 * Math.sin(k * 6 + i)), 0.145); }
    for (const [i, z] of [2.2, 2.85, 3.5, 4.3, 4.95].entries()) { const [f, r] = edges((x) => down(x, z), 1, -4.2); stripe((k) => down(lerp(r + 0.03, lerp(r, f, 0.56), k), z + 0.2 * k + 0.06 * Math.sin(k * 6 + i + 2)), 0.13); }
    for (const z of [1.75, 2.25, 2.75]) { const [f, r] = edges((x) => down(x, z), -4.7, -8); stripe((k) => down(lerp(f - 0.03, lerp(f, r, 0.72), k), z + 0.14 * k), 0.1); stripe((k) => down(lerp(r + 0.03, lerp(r, f, 0.5), k), z + 0.27 + 0.08 * k), 0.08); }
    // Fins, both faces.
    for (const [z, dir] of [[6, -1], [0, 1]]) for (const y of [1.0, 1.42, 1.84, 2.26, 2.68]) { const at = (x, y) => [[x, y, z], [0, 0, dir]], [f, r] = edges((x) => at(x, y), -1.5, -7.5); if (f === null) continue; stripe((k) => at(lerp(f - 0.04, lerp(f, r, 0.68), k), y - 0.18 * k), 0.1); stripe((k) => at(lerp(r + 0.04, lerp(r, f, 0.5), k), y + 0.2 - 0.14 * k), 0.08); }
    // Body: over the back and down both sides; beside the canopy from below upwards.
    for (const [i, x] of [8.15, 7.55, 6.95].entries()) stripe((k) => round(x - 0.3 * k, 2 + 118 * k), 0.1 + i * 0.015);
    for (const x of [6.2, 5.5, 4.8, 4.1, 3.4]) stripe((k) => round(x + 0.28 * k, 128 - 58 * k), 0.13);
    for (const [i, x] of [0.6, -0.15, -0.9, -1.65, -2.4, -3.15, -3.9, -4.65, -5.4, -6.1].entries()) stripe((k) => (x > -2.5 ? round(x - 0.3 * k + 0.08 * Math.sin(k * 7 + i), 1 + (i % 2 ? 62 : 74) * k) : down(x - 0.25 * k + 0.06 * Math.sin(k * 7 + i), 0.01 + 0.9 * k)), 0.13);
    const { COMMON } = await import("/src/engine/types.ts"), id = "stripes"; a.edit((l) => [...l, { ...COMMON, id, kind: "paint", name: "Stripes", strokes }]); window.app.setState({ selected: id });
  });
  await st(() => { window.app.setState({ wheels: true }); window.look([13.3, 9.0, 13.4], [1.05, 0.1, 0.75]); }); await wait(1500);
  // The last stripe is drawn with the mouse, and the picture is taken before it is finished.
  await st(() => window.app.setState((s) => ({ tool: "brush", shared: false, brush: { ...s.brush, color: "#14130f", radius: 0.085, spray: 0, steady: 8, hardness: 0.95, opacity: 1, mirror: true } }))); await wait(150);
  const way = (await st(() => Array.from({ length: 10 }, (_, i) => { const k = i / 9, r = ((9 + 55 * k) * Math.PI) / 180; return window.meet([1.42 - 0.42 * k, Math.cos(r) * 5, Math.sin(r) * 5], [0, -Math.cos(r), -Math.sin(r)]); }))).filter(Boolean);
  await page.mouse.move(way[0].x, way[0].y); await page.mouse.down(); for (const q of way.slice(1)) await page.mouse.move(q.x, q.y, { steps: 6 });
  await wait(3600); await shot("shop-painting"); await page.mouse.up();
  if (only === "painting") { await st(() => window.app.setState({ mode: "split", tool: "move", selected: "stripes" })); await wait(3600); await shot("shop-flat"); }
}
if (!only || only === "pictures") {
  // Over a copy of the skin the aircraft wears, seen from behind and above.
  await page.waitForFunction(() => window.app.getState().worn("fa_18d_late_malaysia").skin, { timeout: 30000 });
  await st(() => { const a = window.app.getState(); void a.paint(a.vehicles.find((v) => v.id === "fa_18d_late_malaysia")); }); await ready();
  await st(() => window.look([-11.25, 7.41, 5.24], [-5.97, 0.1, 1.56])); await wait(400);
  // PICTURE=<file> puts that picture up; it is not part of the repository. Without it, our own poster.
  const n = await layers();
  if (process.env.PICTURE) await st(([data, name]) => window.art.give(fetch(data).then((r) => r.blob()).then((b) => new File([b], name, { type: b.type })), 'input[type="file"]:not([data-for])'), [`data:image/jpeg;base64,${readFileSync(process.env.PICTURE).toString("base64")}`, basename(process.env.PICTURE)]); else await st(() => window.art.give(window.art.north(true), 'input[type="file"]:not([data-for])'));
  await page.waitForFunction((n) => window.app.getState().project.layers.length > n, { timeout: 15000 }, n);
  await st((name) => { const a = window.app.getState(), l = a.project.layers.at(-1); a.patch(l.id, { ...(name && { name }), position: [-6.086, 0.018, 1.334], normal: [-0.0383, 0.9981, 0.0466], up: [0.9992, 0.0383, 0], width: 1.3, detail: 0.35 }); }, process.env.PICTURE_NAME ?? "");
  await st(() => { window.app.setState({ tool: "move", shared: false, selected: window.app.getState().project.layers.at(-1).id }); return window.stage.waitForImages(); }); await wait(4200); await st(() => window.app.setState({ shared: false })); await wait(250); await shot("shop-pictures");
}
if (!only || only === "cockpit") {
  // A skin that has a poster of its own on the glass, as its author made it. Without such a skin, our own poster goes up.
  await page.waitForFunction(() => window.app.getState().skins, { timeout: 30000 });
  const id = await st(() => window.app.getState().skins.find((x) => /rosmontis/i.test(x.id) && x.vehicles.includes("fa_18c_late"))?.id ?? "");
  if (id) { await st((id) => { const a = window.app.getState(); a.wear("fa_18c_late", id); void a.paint(a.vehicles.find((v) => v.id === "fa_18c_late")); }, id); await ready(); await page.click(".views .sit"); await page.waitForFunction(() => window.app.getState().seat === "in", { timeout: 40000 }); }
  else {
    await open("fa_18c_late", "Postcard"); await st(() => window.art.give(window.art.north(false), 'input[data-for="tape"]'));
    await page.waitForFunction(() => window.app.getState().project.layers.some((l) => l.tape), { timeout: 40000 }); await st(() => window.stage.waitForImages());
  }
  console.log("poster:", id || "our own"); await wait(400);
  const [yaw, pitch, fov] = (process.argv[5] ?? "30,-3,72").split(",").map(Number);
  await st(([yaw, pitch, fov]) => { const s = window.stage; window.app.setState({ shared: false, selected: null }); Object.assign(s.seat, { yaw, pitch, fov }); s.touch(); }, [yaw, pitch, fov]); await wait(10500); await shot("shop-cockpit");
}
// The rest is for posts only, one by one.
if (only === "finish") {
  await open("p-51d-20-na", "Mirror finish");
  await st(async () => { const { addCoat } = await import("/src/ui/actions.ts"); addCoat("solid"); const a = window.app.getState(), l = a.project.layers.at(-1); a.patch(l.id, { colors: ["#d3d7da"], finish: "chrome", detail: 0.8 }); });
  await wait(5000); await shot("shop-finish");
}
if (only === "across") {
  await open("su_27", "Both wings"); await st(() => window.look([-20, 14.5, 0.01], [-1.9, 0, 0])); await wait(500); const n = await layers();
  await st(() => window.art.give(window.art.north(true), 'input[type="file"]:not([data-for])')); await page.waitForFunction((n) => window.app.getState().project.layers.length > n, { timeout: 15000 }, n);
  const spot = await st(async () => {
    let best = null; for (let z = 3; z < 6; z += 0.25) { let first = null, last = null; for (let x = 6; x > -9; x -= 0.05) { const q = window.meet([x, 12, z], [0, -1, 0]); if (q && q.point[1] > -1) { first ??= x; last = x; } else if (first !== null) break; } if (first !== null && first - last > 2.4) best = { z, x: (first + last) / 2, chord: first - last }; }
    const q = window.meet([best.x, 12, best.z], [0, -1, 0]), a = window.app.getState(), l = a.project.layers.at(-1); a.patch(l.id, { position: q.point, normal: q.normal, up: [1, 0, 0], width: 2.3, detail: 0.35 });
    const { copyAcross } = await import("/src/ui/actions.ts"); copyAcross(window.app.getState().project.layers.at(-1)); await window.stage.waitForImages(); return best;
  });
  await wait(1800); await st(() => window.look([-20, 14.5, 0.01], [-1.9, 0, 0])); await wait(900);
  const q = await st(() => { const s = window.stage, l = window.app.getState().project.layers.find((x) => x.position?.[2] > 0), r = s.host.getBoundingClientRect(), p = s.toScreen(s.camera.position.clone().set(...l.position)); return [p.x + r.left, p.y + r.top]; });
  console.log(JSON.stringify(spot), JSON.stringify(q)); await st((q) => window.app.setState({ shared: false, tool: "move" }), q);
  if (q[0] > 60 && q[1] > 60 && q[0] < w - 330 && q[1] < h - 60) { await page.mouse.click(q[0], q[1], { button: "right" }); } await wait(2600); console.log("menu", await st(() => document.querySelector(".layer-menu")?.innerText.replace(/\s+/g, " "))); await shot("shop-across");
}
if (only === "library") {
  await page.waitForSelector(".battle-button", { timeout: 30000 }); await page.click("nav button:nth-child(3)"); await page.waitForSelector(".tile"); await wait(600);
  // One nation, and one of its skins on the aircraft beside the list. Looking only: nothing here is marked, made smaller or deleted.
  await st(() => [...document.querySelectorAll(".library button, .panel button, button")].find((b) => b.querySelector("img") && /usa/i.test(b.title + b.ariaLabel + b.querySelector("img").src))?.click()); await wait(700);
  console.log("tile", await st(() => { const t = [...document.querySelectorAll(".tile")].find((x) => /Schwarz/i.test(x.innerText)) ?? document.querySelector(".tile"); const b = t.querySelector(".portrait")?.closest("button") ?? t.querySelector("button"); b.click(); return `${t.innerText.replace(/\s+/g, " ")} | ${b.className} | ${b.ariaLabel ?? b.title}`; }));
  await settled().catch(() => {}); await page.waitForFunction(() => document.querySelector(".stage").dataset.scene === "whole", { timeout: 30000 }).catch(() => console.log("scene not whole"));
  await page.waitForFunction(() => { const e = [...document.querySelectorAll(".tiles .portrait")].filter((x) => { const r = x.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }); return e.length && e.every((x) => x.querySelector("img")); }, { timeout: 40000 }).catch(() => console.log("not all pictures in time"));
  await wait(2500); await shot("shop-library");
}
if (only === "live") {
  // Asks the real site for one page. Run it rarely.
  await st((id) => { const a = window.app.getState(); a.openLive(a.vehicles.find((v) => v.id === id)); }, process.argv[5] ?? "fa_18d_late_malaysia");
  await page.waitForFunction(() => document.querySelectorAll(".post .photo img").length >= 8, { timeout: 30000 }); await wait(2500); await shot("shop-live");
  console.log(await st(() => [...document.querySelectorAll("button[aria-haspopup]")].map((b) => b.innerText.replace(/\s+/g, " ")).join(" | ")));
}
console.log(problems.length, problems.slice(0, 3).join(" | ").slice(0, 400)); await browser.close();
