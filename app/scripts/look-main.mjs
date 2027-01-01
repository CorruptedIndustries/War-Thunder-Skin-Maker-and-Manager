/**
 * The picture that introduces the app: its name over the hangar in summer, with every skin of one aircraft beside it. The angle is the owner's.
 * node scripts/look-main.mjs [vehicle] [nation] [width] [height] [plain]. `plain` leaves the name out.
 */
import { openApp } from "./_app.mjs";
const [id = "fa_18d_late_malaysia", nation = "japan", w = 3440, h = 1360, plain] = process.argv.slice(2);
const { browser, page, problems, settled, shot, wait } = await openApp({ width: +w, height: +h }), st = (f, a) => page.evaluate(f, a);
await st(([id, nation]) => { localStorage.setItem("hangar.pick", JSON.stringify(id)); localStorage.setItem("hangar.nation", nation); localStorage.setItem("hangar.racked", "true"); localStorage.setItem("hangar.winter", "false"); }, [id, nation]);
await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForSelector(".battle-button", { timeout: 30000 }); await settled();
await page.waitForFunction(() => document.querySelector(".stage").dataset.scene === "whole" && [...document.querySelectorAll(".rack canvas, .rack img")].length > 0, { timeout: 45000 });
await st(() => { const s = window.stage; s.glide = null; s.orbit.target.set(0.053, 0.089, 0); s.camera.position.set(11.983, 3.912, -16.896); s.orbit.update(); s.touch(); });
if (!plain) await st(async () => {
  const k = innerWidth / 3440, e = document.createElement("div"); e.innerHTML = "War Thunder Skin Maker<br>and Manager";
  e.style.cssText = `position:fixed;z-index:99;left:${408 * k}px;top:${152 * k}px;font:600 ${128 * k}px/1.14 "Fira Sans Condensed",sans-serif;letter-spacing:.005em;color:#f0432b;text-shadow:0 ${3 * k}px ${5 * k}px rgba(8,10,12,.55),0 0 ${46 * k}px rgba(8,10,12,.5);white-space:nowrap;pointer-events:none`;
  document.body.append(e); await document.fonts.load('600 100px "Fira Sans Condensed"'); await document.fonts.ready;
});
await wait(6000); await shot("main");
console.log(JSON.stringify(await st(() => [...document.querySelectorAll(".rack .skin-card")].length)), "skins", problems.length, problems.slice(0, 2).join(" | ").slice(0, 300));
await browser.close();
