/** The wheels after a repaint, from close: node scripts/look-wheel.mjs [vehicle] */
import { openApp, SHOTS } from "./_app.mjs";
import { writeFileSync } from "node:fs";
const id = process.argv[2] ?? "f-4ej", { browser, page, settled, wait } = await openApp({ width: 1300, height: 800 });
await page.waitForSelector(".row, .slot"); await page.evaluate((id) => { const a = window.app.getState(); a.set({ look: "game" }); a.open(a.vehicles.find((v) => v.id === id)); }, id); await page.waitForSelector(".editor"); await wait(200); await settled();
await page.click(".rail .icon-button:nth-of-type(7)"); await wait(900);
const png = await page.evaluate(async () => { const s = window.stage, o = s.orbit; for (let i = 0; i < 400 && s.busy; i++) await new Promise((q) => setTimeout(q, 50)); o.target.set(1, -1.5, 0); s.camera.position.set(6, -0.6, 7.5); o.update(); await new Promise((r) => setTimeout(r, 300)); const b = await s.picture(1500, 800); let t = ""; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(t); });
writeFileSync(`${SHOTS}w-wheel.png`, Buffer.from(png, "base64")); await browser.close();
