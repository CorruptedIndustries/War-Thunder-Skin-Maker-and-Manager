/** The first seconds after opening, as a strip of pictures: node scripts/look-start.mjs [vehicle] [winter|summer] */
import { api, openApp } from "./_app.mjs";
const [id = "f-4ej", season = "summer"] = process.argv.slice(2);
const { browser, page, problems, shot, wait } = await openApp({ width: 1720, height: 720 });
await page.evaluate(({ id, season }) => { localStorage.setItem("hangar.look", "game"); localStorage.setItem("hangar.pick", JSON.stringify(id)); localStorage.setItem("hangar.winter", String(season === "winter")); localStorage.removeItem("hangar.light.game"); }, { id, season });
await api("editing", { id: null }); const t = Date.now(); await page.reload({ waitUntil: "domcontentloaded" }); problems.length = 0; const at = [];
for (let i = 0; i < 12; i++) { await shot(`start-${i}`); at.push(Date.now() - t); await wait(250); }
await page.waitForFunction(() => window.stage?.floor && !window.stage.busy && window.stage.loaded, { timeout: 30000 }).catch(() => {}); console.log("complete after", Date.now() - t, "pictures at", at.join(), problems.slice(0, 5).join("\n")); await browser.close();
