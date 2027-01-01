/** Which fittings are taken for hanging because they touch nothing. Read the names: a real part of an aircraft must not be here. */
import { openApp } from "./_app.mjs";
const every = Number(process.argv[2] ?? 14), { browser, page, problems } = await openApp();
await page.waitForSelector(".row, .slot", { timeout: 20000 });
const r = await page.evaluate(async (every) => {
  const { readModel } = await import("/src/engine/model.ts"), { bytes } = await import("/src/api.ts");
  const all = [...new Set(window.app.getState().vehicles.map((v) => v.model))].filter((_, i) => i % every === 0), names = {}, end = performance.now() + 45000;
  let n = 0, slow = 0;
  for (const m of all) {
    if (performance.now() > end) break;
    const b = await bytes("mesh", { model: m }), t = performance.now(), model = readModel(b);
    slow = Math.max(slow, performance.now() - t); n++;
    for (const s of model.sets) if (s.role === "stores" && s.shared) for (const p of s.parts) { const k = p.node.replace(/\d+/g, "#"); (names[k] ??= new Set()).add(m); }
  }
  return { n, of: all.length, slow, names: Object.entries(names).map(([k, v]) => [k, [...v].slice(0, 2).join(" ")]).sort() };
}, every);
console.log(`${r.n} of ${r.of} models, slowest ${Math.round(r.slow)} ms, ${r.names.length} names`);
console.log(r.names.filter(([k]) => !/pylon|bomb|rocket|missile|torpedo|weapon|gun_?pod|tank_|_tank|lau_|launcher|rack|pod|apu|aku|mbd|bru|hvar|adapter|fab|bdz|mer_|ter_/.test(k)).map((x) => x.join(" @ ")).join("\n"));
console.log(problems.slice(0, 4).join("\n"));
await browser.close();
