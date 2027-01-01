/** Flags, favourites, how the aircraft is shown, pictures, languages; and that lowered wheels change nothing about the paint. node scripts/view-check.mjs */
import { existsSync, readdirSync, rmSync } from "node:fs";
import { check, finish, openApp } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp({ width: 1440, height: 860 });
const st = (fn, arg) => page.evaluate(fn, arg), PICTURES = new URL("../../research/devdata/War Thunder Skin Maker and Manager/", import.meta.url).pathname.replace(/^\/(\w:)/, "$1").replaceAll("%20", " ");
const press = async (k, ms = 250) => { await page.keyboard.press(k); await wait(ms); };
try {
  await st(() => { for (const k of ["favourites", "recent", "named", "wheels", "pick", "nation", "lang", "look"]) localStorage.removeItem(`hangar.${k}`); });
  await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForSelector(".row"); await settled(); await wait(300); problems.length = 0;
  const flags = await st(() => [...document.querySelectorAll(".flags img")].map((i) => i.naturalWidth > 0 && i.getBoundingClientRect().width > 30));
  check("ten nations as flags, all of them drawn", flags.length === 10 && flags.every(Boolean), flags.join());
  await st(() => document.querySelectorAll(".flags button")[5].click()); await wait(900); await settled();
  check("a flag shows that nation", await st(() => window.app.getState().viewing && document.querySelector(".sheet-head .caption").textContent.includes("Japan")));
  const pics = await st(() => { const e = [...document.querySelectorAll(".shot i")].slice(0, 6); return e.filter((x) => x.style.backgroundImage).length; });
  check("aircraft in the list have their pictures", pics === 6, pics);

  // the name
  const name = () => st(() => window.stage.name.mesh.visible);
  check("the name stands behind the aircraft", await name()); await press("n"); check("N takes it away", !(await name()));
  await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForSelector(".row"); await settled(); await wait(300); problems.length = 0;
  check("and it stays away after a restart", !(await name())); await page.click(".view-tools .icon-button"); await wait(250); check("the button brings it back", await name());

  // there and back: neither look may leave anything behind in the other
  const corner = () => st(async () => { const b = await createImageBitmap(new Blob([await window.stage.picture(320, 180)])), c = new OffscreenCanvas(320, 180), g = c.getContext("2d"); g.drawImage(b, 0, 0); const d = g.getImageData(0, 0, 320, 24).data; let n = 0; for (let i = 0; i < d.length; i += 4) n += d[i] + d[i + 1] + d[i + 2]; return n / (d.length / 4) / 3; });
  const dark = await corner(); await page.click(".look"); await page.waitForSelector(".slot"); await wait(300); await settled(); await page.waitForFunction(() => window.stage.floor.land?.took.all > 0 && window.stage.floor.level.stats.ms > 0, { timeout: 15000 }); await wait(500);
  const sky = await corner(); await page.click(".look"); await page.waitForSelector(".row.plane"); await wait(300); await settled(); await wait(400); const again = await corner();
  check("the plates lie in the dark, the hangar under a sky, and switching back is dark again", dark < 6 && sky > 40 && again < 6, [dark, sky, again].map((x) => x.toFixed(1)).join(", "));

  // favourites
  const id = await st(() => JSON.parse(localStorage.getItem("hangar.pick"))); await press("f");
  check("F marks the aircraft", (await st(() => window.app.getState().favourites)).includes(id), id);
  await page.click(".flags button"); await wait(400);
  check("the star shows what was marked", (await st(() => [...document.querySelectorAll(".row.plane")].map((e) => e.dataset.id))).join() === id);
  await page.click(".row-star"); await wait(200); check("and lets go of it", (await st(() => window.app.getState().favourites.length)) === 0);

  // wheels
  await st(() => { const v = window.app.getState().vehicles.find((x) => x.id === "f-4ej"); window.app.setState({ viewing: { key: "v:f-4ej", model: v.model, name: v.short, base: null } }); }); await wait(200); await settled(); await wait(200);
  const tall = () => st(() => window.app.getState().facts.height), out = await tall(); await press("w"); const folded = await tall();
  check("W folds the wheels", out - folded > 0.4, `${out.toFixed(2)} m, ${folded.toFixed(2)} m`); await press("w");
  const eye = () => st(() => window.stage.camera.position.x); const x = await eye(); await press("t", 900); const turned = await eye(); await press("t", 300); await page.waitForFunction(() => { const x = window.stage.camera.position.x, was = window.__x; window.__x = x; return was !== undefined && Math.abs(x - was) < 0.002; }, { timeout: 6000, polling: 150 }).catch(() => {}); const still = await eye(); await wait(300);
  check("T walks around it, T again stops", Math.abs(turned - x) > 0.05 && Math.abs((await eye()) - still) < 0.02, `${x.toFixed(2)} ${turned.toFixed(2)}`);

  // a picture
  const before = existsSync(PICTURES) ? readdirSync(PICTURES) : []; await press("p", 2500);
  const fresh = readdirSync(PICTURES).filter((f) => !before.includes(f));
  check("P saves a picture", fresh.length === 1 && fresh[0].replace(/_\d+(?=\.png)|\.png$/g, "") === (await st(() => { const id = JSON.parse(localStorage.getItem("hangar.pick")); return window.app.getState().vehicles.find((v) => v.id === id).short.replace(/[^A-Za-z0-9-]+/g, "_"); })), fresh.join()); for (const f of fresh) rmSync(PICTURES + f);
  check("and says so, with a way to it", await st(() => document.querySelector(".notice")?.textContent.includes("Picture saved")));

  // languages
  await page.click(".top .select-button"); await wait(200); const langs = await st(() => [...document.querySelectorAll(".top .select-list button")].map((e) => e.textContent));
  check("eight languages, English first, no Serbian", langs.length === 8 && langs[0] === "English" && !langs.includes("Srpski"), langs.join()); await st(() => [...document.querySelectorAll(".top .select-list button")].find((e) => e.textContent === "Deutsch").click()); await wait(900);
  check("German: the app and the names from the game", await st(() => document.querySelector("nav button").textContent === "Flugzeuge" && document.documentElement.lang === "de"));
  await st(() => window.app.setState({ lang: "en" })); await wait(600);

  // the same door, wheels out and in
  await st(() => { const a = window.app.getState(); a.open(a.vehicles.find((v) => v.id === "f-4ej")); }); await page.waitForSelector(".editor"); await wait(200); await settled();
  const door = await st(() => {
    const s = window.stage, V = s.camera.position.constructor, out = [];
    s.setWheels(true);
    // The part of the body whose corners moved furthest: a gear door. Look straight at the middle of each of its triangles and see where paint would go.
    for (const p of s.pieces.filter((q) => q.set.role === "body" && q.set.down)) for (const part of p.set.parts.filter((q) => /^gear_[lr]\d*$/.test(q.node))) {
      const I = p.set.geometry.index, now = p.set.down.position, was = p.set.geometry.getAttribute("position"), at = (A, n) => new V(A.getX(n), A.getY(n), A.getZ(n));
      for (let i = part.start; i < part.start + part.count && out.length < 60; i += 3 * Math.max(1, Math.floor(part.count / 12))) {
        const n = [0, 1, 2].map((k) => I.getX(i + k)), mid = (A) => at(A, n[0]).add(at(A, n[1])).add(at(A, n[2])).multiplyScalar(1 / 3), a = mid(now), b = mid(was);
        if (a.distanceTo(b) < 0.2) continue;
        const f = s.folded(p.set, { a: n[0], b: n[1], c: n[2] }, a, new V(0, 0, 1));
        out.push(f.point.distanceTo(b));
      }
    }
    return { n: out.length, worst: Math.max(...out) };
  });
  check("paint on a lowered gear door lands where the door is in flight", door.n > 10 && door.worst < 0.002, JSON.stringify(door));

  // every view of an aircraft that sits on its tail
  const views = await st(async () => {
    const s = window.stage, v = window.app.getState().vehicles.find((x) => x.id === "bf-109e-3"), out = {};
    await s.load({ model: v.model, base: null, layers: [] }, {});
    const nose = () => { const V = s.camera.position.constructor, m = s.model, at = (x) => new V(x, (m.min[1] + m.max[1]) / 2, 0).project(s.camera), a = at(m.min[0]), b = at(m.max[0]); return Math.atan2((b.y - a.y) / s.camera.aspect, b.x - a.x) * 180 / Math.PI; };
    const above = () => { const { x, y, tilt } = s.stands, p = s.camera.position; return p.y - y - Math.tan(tilt) * (p.x - x); };
    for (const n of ["top", "left", "right", "front", "back"]) { s.view(n); s.camera.updateMatrixWorld(); out[n] = [Math.round(nose()), +above().toFixed(1)]; }
    const p = window.app.getState().project; await s.load(p, {}); return out;
  });
  check("top view has the nose to the right, side views show it nose-up", Math.abs(views.top[0]) < 3 && views.right[0] > 5 && views.right[0] < 25, JSON.stringify(views));
  check("no view is from under the ground", Object.values(views).every((v) => v[1] > 0), JSON.stringify(views));

  // tyres
  await st(() => window.app.getState().edit((l) => [...l])); await page.click(".rail .icon-button:nth-of-type(8)"); await wait(900); await settled();
  const tyres = await st(() => {
    const s = window.stage, p = s.pieces.find((q) => q.canvas?.keep && q.set.role === "body"), r = s.renderer, N = p.canvas.size, one = new Uint8Array(4), read = (node) => {
      const part = p.set.parts.find((q) => node.test(q.node)), I = p.set.geometry.index, U = p.set.geometry.getAttribute("uv"); let same = 0, n = 0;
      for (let i = part.start; i < part.start + part.count; i += 3 * Math.max(1, Math.floor(part.count / 90))) {
        const c = [0, 1, 2].map((k) => I.getX(i + k)), u = c.reduce((t, k) => t + U.getX(k), 0) / 3, v = c.reduce((t, k) => t + U.getY(k), 0) / 3, x = Math.floor(u * N), y = Math.floor(v * N);
        r.readRenderTargetPixels(p.base, x, y, 1, 1, one); const was = [...one]; r.readRenderTargetPixels(p.canvas.out, x, y, 1, 1, one); n++; if (Math.abs(one[0] - was[0]) + Math.abs(one[1] - was[1]) + Math.abs(one[2] - was[2]) < 8) same++;
      }
      return same / n;
    };
    return { layers: window.app.getState().project.layers.length, wheel: read(/wh?eel/), wing: read(/^wing_l$/) };
  });
  check("a repaint covers the wing and leaves the tyres", tyres.layers === 1 && tyres.wheel > 0.8 && tyres.wing < 0.35, JSON.stringify(tyres));
  await shot("90-view");
} catch (e) { check(e.message, false); await shot("x-view"); }
finish(problems);
await browser.close();
