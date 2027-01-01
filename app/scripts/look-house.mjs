/** Pictures of the Corrupted look, for judging by eye: node scripts/look-house.mjs [width] [height] [vehicle] */
import { api, openApp } from "./_app.mjs";
const [w = 1600, h = 960, id = "fa_18e"] = process.argv.slice(2);
const { browser, page, problems, settled, shot, wait } = await openApp({ width: Number(w), height: Number(h) });
const st = (fn, arg) => page.evaluate(fn, arg);
try {
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  const pick = await st((id) => { const v = window.app.getState().vehicles.find((x) => x.id === id) ?? window.app.getState().vehicles.find((x) => x.id.startsWith(id)); return v.id; }, id);
  await st((pick) => { localStorage.setItem("hangar.look", "house"); localStorage.setItem("hangar.pick", JSON.stringify(pick)); localStorage.setItem("hangar.nation", "usa"); localStorage.setItem("hangar.favourites", JSON.stringify(["f-4ej", "p-51d-5", "a_10a_late"])); localStorage.setItem("hangar.recent", JSON.stringify(["b-17g", "f-4ej"])); }, pick);
  await api("editing", { id: null });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".row"); await settled(); await wait(1200); await shot(`h1-${w}`);
  await page.keyboard.press("n"); await wait(300); await shot(`h2-${w}-noname`);
  await page.click(".flags button"); await wait(900); await shot(`h3-${w}-mine`);
  await page.type(".side .field", "mig-29"); await wait(900); await shot(`h4-${w}-search`);
} catch (e) { console.log("THREW", e.message); await shot("x-house"); }
console.log(problems.slice(0, 10).join("\n") || "no problems");
await browser.close();
