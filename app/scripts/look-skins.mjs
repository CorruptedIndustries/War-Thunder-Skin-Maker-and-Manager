/** Pictures of the skins beside an aircraft and of the library, for judging by eye: node scripts/look-skins.mjs <house|game> [width] [height] [vehicle] */
import { api, openApp } from "./_app.mjs";
const [look = "game", w = 1720, h = 720, id = "fa_18d_late_malaysia"] = process.argv.slice(2);
const { browser, page, problems, settled, shot, wait } = await openApp({ width: Number(w), height: Number(h) });
const st = (fn, arg) => page.evaluate(fn, arg), pictures = (q, ms) => page.waitForFunction((q) => { const e = [...document.querySelectorAll(`${q} .portrait`)].filter((x) => { const r = x.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.left < innerWidth; }); return e.length && e.every((x) => x.querySelector("img")); }, { timeout: ms }, q).catch(() => console.log("not all pictures in time"));
try {
  await st(({ look, id }) => { localStorage.setItem("hangar.look", look); localStorage.setItem("hangar.pick", JSON.stringify(id)); }, { look, id });
  await api("editing", { id: null });
  const t = Date.now(); await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".skin-card", { timeout: 20000 }); console.log("cards after", Date.now() - t); await wait(300); await settled(); console.log("aircraft after", Date.now() - t); await pictures(".skin-cards", 25000); console.log("pictures after", Date.now() - t); await wait(600); await shot(`k1-${look}-${w}`);
  await page.click("nav button:nth-child(3)"); await page.waitForSelector(".tile"); const u = Date.now(); await wait(400); await settled(); await pictures(".tiles", 30000); console.log("library pictures", Date.now() - u, await st(() => document.querySelectorAll(".tile").length)); await wait(500); await shot(`k2-${look}-${w}`);
} catch (e) { console.log("THREW", e.message); await shot("x-skins"); }
console.log(problems.slice(0, 10).join("\n") || "no problems");
await browser.close();
