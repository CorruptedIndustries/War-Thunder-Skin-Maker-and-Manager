/** Aircraft standing, side by side in one picture: node scripts/look-stand.mjs <house|game> <vehicle ids…> */
import { writeFileSync } from "node:fs";
import { openApp, SHOTS } from "./_app.mjs";
const [look = "game", ...want] = process.argv.slice(2), ids = want.length ? want : ["f-4ej", "bf-109e-3", "b-17e", "f_16a_block_10", "p-38e", "ju-87b-2", "he51c1", "mi_24a", "uh_1b"];
const { browser, page, problems, wait } = await openApp({ width: 900, height: 600 });
await page.waitForSelector(".row, .slot", { timeout: 20000 });
await page.evaluate((look) => window.app.setState({ look, screen: "projects", viewing: null }), look); await wait(500);
const cells = [];
for (const id of ids) {
  const r = await page.evaluate(async (id) => {
    const v = window.app.getState().vehicles.find((x) => x.id === id), s = window.stage;
    if (!v) return null;
    await s.load({ model: v.model, base: null, layers: [] }, { preview: true });
    const b = await s.picture(760, 470); let t = ""; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192));
    return { png: btoa(t), s: s.stands, f: window.app.getState().facts };
  }, id);
  if (!r) { console.log(id, "not found"); continue; }
  console.log(id, r.s.kind, ((r.s.tilt * 180) / Math.PI).toFixed(1), Object.values(r.f).map((x) => x.toFixed(1)).join(" x "));
  cells.push(`<figure><img src="data:image/png;base64,${r.png}"><figcaption>${id}</figcaption></figure>`);
}
const sheet = await browser.newPage();
await sheet.setViewport({ width: 1920, height: 900 });
await sheet.setContent(`<style>body{margin:0;background:#111;color:#ddd;font:14px sans-serif;display:grid;grid-template-columns:repeat(3,1fr);gap:6px}figure{margin:0}img{width:100%;display:block}</style>${cells.join("")}`);
await sheet.screenshot({ path: `${SHOTS}s-stand-${look}.jpg`, type: "jpeg", quality: 90, fullPage: true });
console.log(problems.slice(0, 6).join("\n") || "no problems");
await browser.close();
