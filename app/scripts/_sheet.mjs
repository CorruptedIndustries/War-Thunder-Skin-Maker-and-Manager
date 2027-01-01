/** Several pictures in one: node scripts/_sheet.mjs <out> <columns> <files…> */
import { readFileSync } from "node:fs";
import { launchBrowser } from "./_browser.mjs";
import { SHOTS } from "./_app.mjs";
const [out, cols, ...files] = process.argv.slice(2), b = await launchBrowser({ headless: true }), p = await b.newPage();
await p.setViewport({ width: 1900, height: 800 });
await p.setContent(`<style>body{margin:0;background:#111;display:grid;grid-template-columns:repeat(${cols},1fr);gap:4px}img{width:100%;display:block}</style>${files.map((f) => `<img src="data:image/png;base64,${readFileSync(f.includes(":") ? f : SHOTS + f).toString("base64")}">`).join("")}`);
await p.screenshot({ path: SHOTS + out, type: "jpeg", quality: 90, fullPage: true });
await b.close();
