/** The screens with a tank in them, as somebody gets there by clicks: node scripts/look-tanks-ui.mjs [width] [height] [language]. `WHOLE=1` waits for the hangar around it. */
import { openApp } from "./_app.mjs";
const [w = 1600, h = 900, lang = "en"] = process.argv.slice(2);
const { browser, page, problems, settled, shot, wait } = await openApp({ width: Number(w), height: Number(h) }), st = (f, a) => page.evaluate(f, a);
const whole = () => (process.env.WHOLE ? page.waitForFunction(() => document.querySelector(".stage").dataset.scene === "whole", { timeout: 80000 }) : wait(600));
try {
  await st((lang) => { localStorage.setItem("hangar.look", "game"); localStorage.setItem("hangar.lang", lang); localStorage.setItem("hangar.pick", '"f_16a_block_10"'); localStorage.setItem("hangar.light.game", '"day"'); }, lang);
  await page.reload({ waitUntil: "domcontentloaded" }); problems.length = 0; await page.waitForSelector(".slot", { timeout: 20000 });
  await page.click(".lineup footer .tab:nth-child(3)");
  await page.click('.nation-bar .tab:nth-child(2)'); await wait(400); await settled(); await whole();
  await shot("ui-tanks-line");
  await page.click(".research"); await wait(900); await shot("ui-tanks-tree");
  await page.type(".tree-window .field", "Leopard 2A4"); await wait(700); await shot("ui-tanks-search");
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await st(() => window.app.getState().choose("germ_stug_iii_ausf_g")); await wait(500); await settled(); await whole();
  await shot("ui-tanks-stug");
  await page.click(".battle-button"); await page.waitForSelector(".editor"); await wait(400); await settled(); await whole();
  await shot("ui-tanks-editor");
} catch (e) { console.log("THREW", e.message); await shot("x-ui-tanks"); }
console.log(problems.slice(0, 8).join("\n") || "no problems");
await browser.close();
