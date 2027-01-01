/** One picture each of very different aircraft, plus what the app decided is skin, stores and cockpit. */
import { openApp, SHOTS } from "./_app.mjs";
import { writeFileSync } from "node:fs";
const want = process.argv.slice(2);
const ids = want.length ? want : ["i_15_1934", "p-51d-5", "b-17g", "tu_95m", "fa_18d_late_malaysia", "mig_29n", "ah_64d", "mi_24a", "su_27", "me_262a1a", "p-38g", "a_10a_late", "ju-87b2", "jas39c", "f_14a_early", "yak-3"];
const { browser, page, problems, settled } = await openApp({ width: 1000, height: 640 });
try {
  await page.waitForSelector(".row", { timeout: 20000 });
  const all = await page.evaluate(() => window.app.getState().vehicles.map((v) => v.id));
  const chosen = ids.map((q) => all.find((i) => i === q) ?? all.find((i) => i.startsWith(q.replaceAll("-", "_"))) ?? all.find((i) => i.includes(q))).filter(Boolean);
  const cells = [];
  for (const id of chosen) {
    const t = Date.now();
    await page.evaluate((id) => { const v = window.app.getState().vehicles.find((x) => x.id === id); window.app.getState().open(v); }, id);
    await new Promise((r) => setTimeout(r, 80));
    await settled().catch(() => console.log("did not settle", id));
    const ms = Date.now() - t;
    const png = await page.evaluate(async () => { const b = await window.stage.picture(560, 340); let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); });
    const parts = await page.evaluate(() => window.app.getState().parts.map((p) => `${p.role[0]}:${p.texture}`));
    console.log(id, `${ms} ms`, parts.filter((p) => p[0] === "b").join(" "), `| stores ${parts.filter((p) => p[0] === "s").length} cockpit ${parts.filter((p) => p[0] === "c").length}`);
    cells.push(`<figure><img src="data:image/png;base64,${png}"><figcaption>${id}</figcaption></figure>`);
  }
  const sheet = await browser.newPage();
  await sheet.setViewport({ width: 1640, height: 1100 });
  await sheet.setContent(`<style>body{margin:0;background:#111;color:#ddd;font:14px sans-serif;display:grid;grid-template-columns:repeat(4,1fr);gap:6px}figure{margin:0}img{width:100%;display:block}</style>${cells.join("")}`);
  await sheet.screenshot({ path: `${SHOTS}30-fleet.png`, fullPage: true });
} catch (e) { console.log("THREW", e.message); }
console.log(problems.slice(0, 10).join("\n") || "no problems");
await browser.close();
