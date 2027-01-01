/** The War Thunder look as somebody opens it, whole window: node scripts/look-app.mjs <vehicle> <name> [winter|summer] [width] [height] [day|studio|dusk] */
import { api, openApp } from "./_app.mjs";
const [id = "f-4ej", name = "app", season = "summer", w = 3440, h = 1440, light = "day"] = process.argv.slice(2);
const { browser, page, problems, settled, shot, wait } = await openApp({ width: Number(w), height: Number(h) });
try {
  await page.evaluate(({ id, season, light }) => { localStorage.setItem("hangar.look", "game"); localStorage.setItem("hangar.pick", JSON.stringify(id)); localStorage.setItem("hangar.winter", String(season === "winter")); localStorage.setItem("hangar.light.game", JSON.stringify(light)); localStorage.removeItem("hangar.picks"); }, { id, season, light });
  await api("editing", { id: null }); const t = Date.now(); await page.reload({ waitUntil: "domcontentloaded" }); problems.length = 0;
  await page.waitForSelector(".slot", { timeout: 20000 }); await wait(200); await settled(); const seen = Date.now() - t;
  await page.waitForFunction(() => document.querySelector(".stage").dataset.scene === "whole", { timeout: 30000 }); const all = Date.now() - t;
  await wait(2500); await shot(`app-${name}`);
  console.log({ seen, all, ...(await page.evaluate(() => ({ pace: window.stage.pace, done: window.stage.done, fov: window.stage.camera.fov, at: window.stage.camera.position.toArray().map((x) => +x.toFixed(1)) }))) });
} catch (e) { console.log("THREW", e.message); await shot("x-app"); }
console.log(problems.slice(0, 8).join("\n") || "no problems");
await browser.close();
